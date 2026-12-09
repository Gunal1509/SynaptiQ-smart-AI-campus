require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { MongoClient, ObjectId } = require('mongodb');
const db = require('./db');

const app = express();
const SECRET_KEY = process.env.JWT_SECRET;
if (!SECRET_KEY) {
    console.error('FATAL: JWT_SECRET environment variable is required.');
    process.exit(1);
}
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const MYSQL_PASSWORD = process.env.MYSQL_PASSWORD;
if (!DATABASE_URL && (MYSQL_PASSWORD === undefined || MYSQL_PASSWORD === '')) {
    console.error('FATAL: Either DATABASE_URL (PostgreSQL) or MYSQL_PASSWORD (MySQL) environment variable is required.');
    process.exit(1);
}
const PRIMARY_ADMIN_EMAIL = process.env.PRIMARY_ADMIN_EMAIL || 'sivagunal15@gmail.com';
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);

app.use(cors((req, callback) => {
    const origin = req.headers.origin;
    if (!origin || ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGINS.includes('*')) {
        return callback(null, { origin: true, allowedHeaders: ['Content-Type', 'Authorization'] });
    }
    try {
        const parsedOrigin = new URL(origin);
        const originHost = parsedOrigin.host;
        const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
        if (originHost && reqHost && originHost === reqHost) {
            return callback(null, { origin: true, allowedHeaders: ['Content-Type', 'Authorization'] });
        }
        if (parsedOrigin.protocol === 'https:' && (originHost.endsWith('.vercel.app') || originHost.endsWith('.trycloudflare.com'))) {
            return callback(null, { origin: true, allowedHeaders: ['Content-Type', 'Authorization'] });
        }
    } catch (_) {
        // Invalid origin URL; fall through to deny
    }
    return callback(new Error('Not allowed by CORS'));
}));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

const promiseDb = {
    query: (sql, params = []) => db.query(sql, params),
};

// MongoDB Connection for Admin Data Viewer and File Stats
const mongoUri = process.env.MONGODB_URI || "mongodb://localhost:27017/";
const mongoClient = new MongoClient(mongoUri);
let mongoDb = null;

const readyPromise = Promise.all([
    db.initDatabase({
        bcrypt,
        primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
        adminSeedPassword: process.env.ADMIN_SEED_PASSWORD,
        adminSeedName: process.env.ADMIN_SEED_NAME || 'Campus Admin',
    }).catch((err) => {
        console.warn('Database init warning in server.js:', err.message);
    }),
    mongoClient.connect().then(() => {
        mongoDb = mongoClient.db(process.env.MONGODB_DB || "ai_campus");
        console.log("Connected to MongoDB for Admin data services");
    }).catch((err) => {
        console.warn("MongoDB connection warning in server.js:", err.message);
    }),
]);

app.use(async (req, res, next) => {
    await readyPromise;
    next();
});

// Helper: Extract client IP & User-Agent
const getClientInfo = (req) => {
    const rawIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
    const ip = rawIp.split(',')[0].trim().replace(/^.*:/, '');
    const userAgent = req.headers['user-agent'] || 'Unknown Browser';
    return { ip: ip || '127.0.0.1', userAgent };
};

// Helper: Log Login Activity
const recordLoginActivity = async (email, status, userId, req) => {
    try {
        const { ip, userAgent } = getClientInfo(req);
        await promiseDb.query(
            'INSERT INTO login_activity (user_id, email, ip_address, user_agent, status) VALUES (?, ?, ?, ?, ?)',
            [userId || null, email, ip, userAgent, status]
        );
    } catch (e) {
        console.error('Failed to record login activity:', e.message);
    }
};

// Helper: Get System Setting
const getSystemSetting = async (key, fallback = 'false') => {
    try {
        const [rows] = await promiseDb.query('SELECT setting_value FROM system_settings WHERE setting_key = ?', [key]);
        if (rows && rows.length > 0) {
            return rows[0].setting_value;
        }
        return fallback;
    } catch (e) {
        return fallback;
    }
};

// ==========================================
// MIDDLEWARE
// ==========================================

// Authenticate JWT Token
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ message: 'Access denied. Authentication token required.' });
    }

    jwt.verify(token, SECRET_KEY, async (err, decoded) => {
        if (err) {
            return res.status(403).json({ message: 'Invalid or expired session. Please log in again.' });
        }
        
        // Fresh verification of status & role from DB
        try {
            const [users] = await promiseDb.query('SELECT id, name, email, roll_no, role, status FROM users WHERE id = ?', [decoded.id]);
            if (!users || users.length === 0) {
                return res.status(401).json({ message: 'User account not found.' });
            }
            const user = users[0];
            if (user.status !== 'approved') {
                return res.status(403).json({ message: `Account is not active (status: ${user.status}).` });
            }
            req.user = user;
            next();
        } catch (dbErr) {
            console.error('Auth DB verification failed:', dbErr.message);
            return res.status(503).json({ message: 'Authentication verification temporarily unavailable.' });
        }
    });
};

// Require College Management or Administrator Role
const requireAdmin = (req, res, next) => {
    if (!req.user || !['admin', 'college'].includes(req.user.role)) {
        return res.status(403).json({ message: 'Access forbidden. College Management or Administrator privileges required.' });
    }
    next();
};

// ==========================================
// PUBLIC & AUTHENTICATION ENDPOINTS
// ==========================================

// System Status (Public)
app.get('/health', async (req, res) => {
    try {
        await promiseDb.query('SELECT 1');
        res.status(200).json({ ok: true, service: 'synaptiq-node', sql_dialect: db.dbDialect, sql: 'connected', mongodb: mongoDb ? 'connected' : 'pending' });
    } catch (err) {
        res.status(503).json({ ok: false, service: 'synaptiq-node', sql_dialect: db.dbDialect, error: err.message });
    }
});

app.get('/system-status', async (req, res) => {
    try {
        const [settings] = await promiseDb.query('SELECT setting_key, setting_value FROM system_settings');
        const settingsMap = {};
        settings.forEach(s => {
            settingsMap[s.setting_key] = s.setting_value;
        });
        res.json({
            maintenance_mode: settingsMap.maintenance_mode === 'true',
            allow_signups: settingsMap.allow_signups !== 'false',
            require_admin_approval: settingsMap.require_admin_approval === 'true',
            announcement_banner_enabled: settingsMap.announcement_banner_enabled !== 'false'
        });
    } catch (e) {
        res.json({
            maintenance_mode: false,
            allow_signups: true,
            require_admin_approval: false,
            announcement_banner_enabled: true
        });
    }
});

// Helper: normalize account type between college student and public learner
function normalizeUserType(val) {
    return String(val || '').trim().toLowerCase() === 'public' ? 'public' : 'college_student';
}

// Helper: keep college_students in sync when a college student registers or updates profile
async function upsertCollegeStudentRecord({
    collegeName,
    rollNo,
    studentName,
    email,
    department = null,
    year = null,
    section = null,
    phone = null,
    cgpa = null,
    attendancePct = null,
    status = 'active',
    overwriteExisting = true,
}) {
    if (!collegeName || !rollNo) return;
    const cleanCollege = String(collegeName).trim();
    const cleanRoll = String(rollNo).trim().toUpperCase();
    const [existing] = await promiseDb.query(
        'SELECT id FROM college_students WHERE LOWER(college_name) = LOWER(?) AND LOWER(roll_no) = LOWER(?) LIMIT 1',
        [cleanCollege, cleanRoll]
    );
    if (existing && existing.length > 0) {
        if (!overwriteExisting) return;
        await promiseDb.query(
            `UPDATE college_students
             SET student_name = COALESCE(NULLIF(?, ''), student_name),
                 email = COALESCE(NULLIF(?, ''), email),
                 department = COALESCE(NULLIF(?, ''), department),
                 year = COALESCE(NULLIF(?, ''), year),
                 section = COALESCE(NULLIF(?, ''), section),
                 phone = COALESCE(NULLIF(?, ''), phone),
                 cgpa = COALESCE(NULLIF(?, ''), cgpa),
                 attendance_pct = COALESCE(NULLIF(?, ''), attendance_pct),
                 status = COALESCE(NULLIF(?, ''), status)
             WHERE id = ?`,
            [
                studentName || '',
                email || '',
                department || '',
                year || '',
                section || '',
                phone || '',
                cgpa || '',
                attendancePct || '',
                status || '',
                existing[0].id,
            ]
        );
    } else {
        await promiseDb.query(
            `INSERT INTO college_students
             (college_name, roll_no, student_name, email, department, year, section, phone, cgpa, attendance_pct, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                cleanCollege,
                cleanRoll,
                studentName || cleanRoll,
                email || null,
                department || 'IT',
                year || null,
                section || null,
                phone || null,
                cgpa || null,
                attendancePct || null,
                status || 'active',
            ]
        );
    }
}

// Helper: get or update common default password hash for a college
async function resolveCollegePasswordHash({ collegeName, commonPassword = '', requirePassword = true }) {
    const cleanCollege = String(collegeName || '').trim();
    if (!cleanCollege) {
        throw Object.assign(new Error('College name is required.'), { statusCode: 400 });
    }

    const supplied = String(commonPassword || '').trim();
    if (supplied) {
        if (supplied.length < 6) {
            throw Object.assign(new Error('Common college password must be at least 6 characters long.'), { statusCode: 400 });
        }
        const hash = await bcrypt.hash(supplied, 10);
        const [existing] = await promiseDb.query(
            'SELECT id FROM colleges WHERE LOWER(college_name) = LOWER(?) LIMIT 1',
            [cleanCollege]
        );
        if (existing && existing.length > 0) {
            await promiseDb.query(
                'UPDATE colleges SET common_password_hash = ?, updated_at = NOW() WHERE id = ?',
                [hash, existing[0].id]
            );
        } else {
            await promiseDb.query(
                'INSERT INTO colleges (college_name, common_password_hash) VALUES (?, ?)',
                [cleanCollege, hash]
            );
        }
        return hash;
    }

    const [rows] = await promiseDb.query(
        'SELECT common_password_hash FROM colleges WHERE LOWER(college_name) = LOWER(?) LIMIT 1',
        [cleanCollege]
    );
    if (rows && rows.length > 0 && rows[0].common_password_hash) {
        return rows[0].common_password_hash;
    }

    if (requirePassword) {
        throw Object.assign(
            new Error(`No common password configured yet for "${cleanCollege}". Enter a Common College Password (min 6 chars) first.`),
            { statusCode: 400 }
        );
    }
    return null;
}

// Helper: provision or sync approved portal login accounts for college students
async function provisionCollegeStudentLogins(studentsList, passwordHash, { resetPendingPasswords = false } = {}) {
    const valid = (studentsList || []).filter((s) => s.email && s.roll_no && s.student_name);
    if (valid.length === 0 || !passwordHash) return 0;

    const userPlaceholders = [];
    const userValues = [];
    const profilePlaceholders = [];
    const profileValues = [];

    for (const s of valid) {
        const cleanEmail = String(s.email).trim().toLowerCase();
        const cleanRoll = String(s.roll_no).trim().toUpperCase();
        const cleanName = String(s.student_name).trim();
        const cleanCollege = String(s.college_name).trim();

        userPlaceholders.push('(?, ?, ?, ?, ?, ?, TRUE, ?, ?)');
        userValues.push(cleanName, cleanEmail, cleanRoll, 'college_student', cleanCollege, passwordHash, 'student', 'approved');

        profilePlaceholders.push('(?, ?, ?, ?, ?, ?, ?, ?)');
        profileValues.push(
            cleanEmail,
            cleanName,
            cleanRoll,
            'college_student',
            cleanCollege,
            s.department || 'IT',
            s.year || null,
            s.phone || null
        );
    }

    // Batch insert new login accounts (ON CONFLICT DO NOTHING / INSERT IGNORE preserves users who customized credentials)
    const chunkSize = 100;
    for (let i = 0; i < valid.length; i += chunkSize) {
        const chunkUsersPh = userPlaceholders.slice(i, i + chunkSize);
        const chunkUsersVals = userValues.slice(i * 9, (i + chunkSize) * 9);
        await promiseDb.query(
            `INSERT IGNORE INTO users
             (name, email, roll_no, user_type, college_name, password, must_change_password, role, status)
             VALUES ${chunkUsersPh.join(', ')}`,
            chunkUsersVals
        );

        const chunkProfPh = profilePlaceholders.slice(i, i + chunkSize);
        const chunkProfVals = profileValues.slice(i * 8, (i + chunkSize) * 8);
        await promiseDb.query(
            `INSERT IGNORE INTO student_profiles
             (email, student_name, reg_no, user_type, college_name, department, year, phone)
             VALUES ${chunkProfPh.join(', ')}`,
            chunkProfVals
        );
    }

    if (resetPendingPasswords && valid.length > 0) {
        const targetCollege = String(valid[0].college_name).trim();
        await promiseDb.query(
            `UPDATE users
             SET password = ?
             WHERE LOWER(COALESCE(college_name, '')) = LOWER(?)
               AND role = 'student'
               AND must_change_password = TRUE`,
            [passwordHash, targetCollege]
        );
    }

    return valid.length;
}

// Public Colleges Directory (non-PII summary for Signup / Login / Profile autocomplete)
app.get('/colleges', async (req, res) => {
    try {
        const [rows] = await promiseDb.query(`
            SELECT college_name, COUNT(*) AS student_count
            FROM college_students
            WHERE college_name IS NOT NULL AND TRIM(college_name) != ''
            GROUP BY college_name
            ORDER BY student_count DESC, college_name ASC
        `);
        res.json(rows || []);
    } catch (err) {
        console.error('Error listing colleges:', err);
        res.status(500).json({ message: 'Error loading colleges directory.' });
    }
});

// Verify Token Endpoint
app.get('/verify-token', authenticateToken, (req, res) => {
    return res.status(200).json({ valid: true, user: req.user });
});

// Register / Signup
app.post('/signup', async (req, res) => {
    const { name, email, password, roll_no, user_type, college_name } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();
    const resolvedType = normalizeUserType(user_type);
    const cleanCollege = (college_name || '').trim() || null;
    const cleanRoll = resolvedType === 'public' ? null : ((roll_no || '').trim().toUpperCase() || null);

    if (!name || !cleanEmail || !password) {
        return res.status(400).json({ message: 'Name, email, and password are required.' });
    }

    if (resolvedType === 'college_student' && !cleanCollege) {
        return res.status(400).json({ message: 'College Name is required when signing up as a College Student.' });
    }

    try {
        // Check if signups are currently allowed
        const allowSignups = await getSystemSetting('allow_signups', 'true');
        if (allowSignups === 'false') {
            return res.status(403).json({ message: 'Student registration is currently closed by the administrator.' });
        }

        // Check if email already exists
        const [existing] = await promiseDb.query('SELECT id FROM users WHERE email = ?', [cleanEmail]);
        if (existing && existing.length > 0) {
            return res.status(409).json({ message: 'An account with this email address already exists.' });
        }

        // Check roll number uniqueness if supplied
        if (cleanRoll) {
            const [existingRoll] = await promiseDb.query(
                'SELECT id FROM users WHERE LOWER(roll_no) = LOWER(?)',
                [cleanRoll]
            );
            if (existingRoll && existingRoll.length > 0) {
                return res.status(409).json({ message: 'An account with this roll number already exists.' });
            }
        }

        const securepass = await bcrypt.hash(password, 10);

        // Check if admin approval is required
        const requireApproval = await getSystemSetting('require_admin_approval', 'false');
        const status = (requireApproval === 'true') ? 'pending' : 'approved';
        const role = 'student';

        await promiseDb.query(
            'INSERT INTO users (name, email, roll_no, user_type, college_name, password, role, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [name.trim(), cleanEmail, cleanRoll, resolvedType, cleanCollege, securepass, role, status]
        ).then(async ([insertResult]) => {
            let rosterDept = null;
            let rosterYear = null;
            let rosterPhone = null;

            if (resolvedType === 'college_student' && cleanCollege && cleanRoll) {
                const [rosterRows] = await promiseDb.query(
                    'SELECT department, year, phone FROM college_students WHERE LOWER(college_name) = LOWER(?) AND LOWER(roll_no) = LOWER(?) LIMIT 1',
                    [cleanCollege, cleanRoll]
                ).catch(() => [[]]);

                if (rosterRows && rosterRows.length > 0) {
                    rosterDept = rosterRows[0].department || null;
                    rosterYear = rosterRows[0].year || null;
                    rosterPhone = rosterRows[0].phone || null;
                } else {
                    await upsertCollegeStudentRecord({
                        collegeName: cleanCollege,
                        rollNo: cleanRoll,
                        studentName: name.trim(),
                        email: cleanEmail,
                        overwriteExisting: false,
                    }).catch(() => {});
                }
            }

            await promiseDb.query(
                'INSERT IGNORE INTO student_profiles (email, student_name, reg_no, user_type, college_name, department, year, phone) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [cleanEmail, name.trim(), cleanRoll, resolvedType, cleanCollege, rosterDept, rosterYear, rosterPhone]
            );
            return insertResult;
        });

        const [createdUserRows] = await promiseDb.query(
            'SELECT id FROM users WHERE email = ? LIMIT 1',
            [cleanEmail]
        );
        const result = { insertId: createdUserRows[0]?.id || null };

        if (status === 'pending') {
            return res.status(201).json({
                message: 'Account registered successfully! Your account is pending administrator approval before you can log in.',
                requiresApproval: true,
                user: {
                    id: result.insertId,
                    name: name.trim(),
                    email: cleanEmail,
                    roll_no: cleanRoll,
                    user_type: resolvedType,
                    college_name: cleanCollege,
                    role,
                    status
                }
            });
        }

        // Auto-approved: issue JWT token
        const token = jwt.sign(
            {
                id: result.insertId,
                email: cleanEmail,
                roll_no: cleanRoll,
                user_type: resolvedType,
                college_name: cleanCollege,
                name: name.trim(),
                role,
                status
            },
            SECRET_KEY,
            { expiresIn: "24h" }
        );

        return res.status(201).json({
            message: 'User registered successfully',
            token,
            user: {
                id: result.insertId,
                name: name.trim(),
                email: cleanEmail,
                roll_no: cleanRoll,
                user_type: resolvedType,
                college_name: cleanCollege,
                role,
                status
            }
        });

    } catch (err) {
        console.error('Signup error:', err);
        return res.status(500).json({ message: 'Internal server error during registration.' });
    }
});

// Login (supports College Student + College Name, Public User learning sign-in, and College Admin portal)
app.post('/login', async (req, res) => {
    const { identifier, email, roll_no, password, portalType = 'student', user_type, college_name } = req.body;
    const loginId = (identifier || email || roll_no || '').trim();
    const requestedType = user_type !== undefined && user_type !== null && String(user_type).trim() !== ''
        ? normalizeUserType(user_type)
        : null;
    const cleanCollegeInput = (college_name || '').trim();

    if (!loginId || !password) {
        return res.status(400).json({ message: 'Please provide your email or roll number along with your password.' });
    }

    if (portalType === 'student' && requestedType === 'college_student' && !cleanCollegeInput) {
        return res.status(400).json({ message: 'Please enter your College Name to sign in as a College Student.' });
    }

    try {
        const [result] = await promiseDb.query(
            `SELECT u.*, p.reg_no, p.user_type AS profile_user_type, p.college_name AS profile_college_name
             FROM users u
             LEFT JOIN student_profiles p ON u.email = p.email
             WHERE LOWER(u.email) = LOWER(?)
                OR LOWER(COALESCE(u.roll_no, '')) = LOWER(?)
                OR LOWER(COALESCE(p.reg_no, '')) = LOWER(?)
             ORDER BY CASE WHEN LOWER(COALESCE(u.college_name, p.college_name, '')) = LOWER(?) THEN 0 ELSE 1 END, u.id ASC
             LIMIT 1`,
            [loginId, loginId, loginId, cleanCollegeInput || '']
        );

        if (!result || result.length === 0) {
            await recordLoginActivity(loginId, 'user_not_found', null, req);
            return res.status(401).json({ message: 'No account found with this email or roll number.' });
        }

        const user = result[0];
        const isPasswordValid = await bcrypt.compare(password, user.password);

        if (!isPasswordValid) {
            await recordLoginActivity(user.email, 'failed_password', user.id, req);
            return res.status(401).json({ message: 'Incorrect password. Please try again.' });
        }

        const accountType = user.user_type || user.profile_user_type || 'college_student';
        let finalCollegeName = (user.college_name || user.profile_college_name || '').trim();

        // Enforce College Management Portal access check when logging into the College portal
        if (portalType === 'college' && !['admin', 'college'].includes(user.role)) {
            await recordLoginActivity(user.email, 'college_portal_denied', user.id, req);
            return res.status(403).json({
                message: 'Access restricted to authorized College Management or Administrator accounts.'
            });
        }

        // Enforce College Student vs Public User login checks when specified by client
        if (portalType === 'student' && requestedType === 'college_student') {
            if (accountType === 'public' && user.role === 'student') {
                return res.status(403).json({
                    message: 'This account is registered as a Public User. Please switch to Public User Sign In.'
                });
            }
            if (finalCollegeName && finalCollegeName.toLowerCase() !== cleanCollegeInput.toLowerCase()) {
                await recordLoginActivity(user.email, 'college_mismatch', user.id, req);
                return res.status(401).json({
                    message: 'College name does not match the registered college for this account.'
                });
            }
            if (!finalCollegeName && cleanCollegeInput) {
                finalCollegeName = cleanCollegeInput;
                await promiseDb.query('UPDATE users SET college_name = ? WHERE id = ?', [finalCollegeName, user.id]).catch(() => {});
                await promiseDb.query(
                    'INSERT IGNORE INTO student_profiles (email, student_name, reg_no, user_type, college_name) VALUES (?, ?, ?, ?, ?)',
                    [user.email, user.name, user.roll_no || user.reg_no || null, 'college_student', finalCollegeName]
                ).catch(() => {});
                await promiseDb.query('UPDATE student_profiles SET college_name = ? WHERE email = ? AND (college_name IS NULL OR college_name = ?)', [finalCollegeName, user.email, '']).catch(() => {});
            }
        } else if (portalType === 'student' && requestedType === 'public') {
            if (accountType === 'college_student' && finalCollegeName && user.role === 'student') {
                return res.status(403).json({
                    message: 'This account belongs to a College Student profile. Please use College Student Sign In with your College Name.'
                });
            }
        }

        // Check Maintenance Mode
        const maintenanceMode = await getSystemSetting('maintenance_mode', 'false');
        if (maintenanceMode === 'true' && !['admin', 'college'].includes(user.role)) {
            await recordLoginActivity(user.email, 'maintenance_blocked', user.id, req);
            return res.status(503).json({
                message: 'The Campus Portal is currently undergoing scheduled system maintenance. Please check back shortly.'
            });
        }

        // Check Account Approval Status
        if (user.status === 'pending') {
            await recordLoginActivity(user.email, 'pending_approval', user.id, req);
            return res.status(403).json({
                message: 'Your account is pending administrator approval. Please wait for an administrator to activate your access.'
            });
        }

        if (user.status === 'suspended') {
            await recordLoginActivity(user.email, 'suspended', user.id, req);
            return res.status(403).json({
                message: 'Your account has been suspended by the campus administrator.'
            });
        }

        if (user.status === 'rejected') {
            await recordLoginActivity(user.email, 'rejected', user.id, req);
            return res.status(403).json({
                message: 'Your registration request was declined by the administrator.'
            });
        }

        // Successful Login
        const resolvedRollNo = user.roll_no || user.reg_no || '';
        await promiseDb.query('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);
        await recordLoginActivity(user.email, 'success', user.id, req);

        const token = jwt.sign(
            {
                id: user.id,
                email: user.email,
                roll_no: resolvedRollNo,
                user_type: accountType,
                college_name: finalCollegeName || null,
                must_change_password: Boolean(user.must_change_password),
                name: user.name,
                role: user.role || 'student',
                status: user.status
            },
            SECRET_KEY,
            { expiresIn: "24h" }
        );

        return res.status(200).json({
            message: 'Login successful',
            token,
            user: {
                id: user.id,
                email: user.email,
                roll_no: resolvedRollNo,
                user_type: accountType,
                college_name: finalCollegeName || null,
                must_change_password: Boolean(user.must_change_password),
                name: user.name,
                role: user.role || 'student',
                status: user.status
            }
        });

    } catch (err) {
        console.error('Login error:', err);
        return res.status(500).json({ message: 'Internal server error checking credentials.' });
    }
});

// Change Password (Protected - lets provisioned students replace the college common password after first login)
app.post('/change-password', authenticateToken, async (req, res) => {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) {
        return res.status(400).json({ message: 'Current password and new password are required.' });
    }
    if (String(new_password).length < 6) {
        return res.status(400).json({ message: 'New password must be at least 6 characters long.' });
    }
    if (current_password === new_password) {
        return res.status(400).json({ message: 'New password must be different from the current/common password.' });
    }

    try {
        const [rows] = await promiseDb.query('SELECT * FROM users WHERE email = ? LIMIT 1', [req.user.email]);
        if (!rows || rows.length === 0) {
            return res.status(404).json({ message: 'User account not found.' });
        }
        const user = rows[0];
        const valid = await bcrypt.compare(current_password, user.password);
        if (!valid) {
            return res.status(401).json({ message: 'Current password is incorrect.' });
        }

        const nextHash = await bcrypt.hash(new_password, 10);
        await promiseDb.query(
            'UPDATE users SET password = ?, must_change_password = FALSE WHERE id = ?',
            [nextHash, user.id]
        );

        const resolvedRollNo = user.roll_no || '';
        const token = jwt.sign(
            {
                id: user.id,
                email: user.email,
                roll_no: resolvedRollNo,
                user_type: user.user_type || 'college_student',
                college_name: user.college_name || null,
                must_change_password: false,
                name: user.name,
                role: user.role || 'student',
                status: user.status
            },
            SECRET_KEY,
            { expiresIn: "24h" }
        );

        res.json({
            message: 'Password updated successfully! You can now sign in with your personal password.',
            token,
            user: {
                id: user.id,
                email: user.email,
                roll_no: resolvedRollNo,
                user_type: user.user_type || 'college_student',
                college_name: user.college_name || null,
                must_change_password: false,
                name: user.name,
                role: user.role || 'student',
                status: user.status
            }
        });
    } catch (err) {
        console.error('Change password error:', err);
        res.status(500).json({ message: 'Failed to update password.' });
    }
});

// ==========================================
// STUDENT PROFILES
// ==========================================

// Save or Update Profile (Supports both College Students and Public Users)
app.post('/profile', authenticateToken, async (req, res) => {
    const {
        student_name,
        reg_no,
        department,
        year,
        phone,
        profile_photo,
        user_type,
        college_name
    } = req.body;

    const email = req.user.email || req.body.email;

    if (profile_photo && typeof profile_photo === 'string' && profile_photo.length > 5 * 1024 * 1024) {
        return res.status(413).json({ message: 'Avatar image payload is too large. Please select a smaller photo.' });
    }

    try {
        const [rows] = await promiseDb.query('SELECT * FROM student_profiles WHERE email = ?', [email]);
        const [userRows] = await promiseDb.query('SELECT name, roll_no, user_type, college_name FROM users WHERE email = ?', [email]);
        const existingUser = userRows && userRows[0] ? userRows[0] : {};
        const existingProfile = rows && rows[0] ? rows[0] : null;

        const cleanType = user_type
            ? normalizeUserType(user_type)
            : (existingProfile?.user_type || existingUser.user_type || 'college_student');

        const hasCollegeField = Object.prototype.hasOwnProperty.call(req.body, 'college_name');
        const cleanCollege = hasCollegeField
            ? ((college_name || '').trim() || null)
            : (existingProfile?.college_name || existingUser.college_name || null);

        if (cleanType === 'college_student' && hasCollegeField && !cleanCollege) {
            return res.status(400).json({ message: 'College Name is required for College Student profiles.' });
        }

        const cleanRoll = (reg_no || '').trim().toUpperCase() || null;
        const lockedRoll = (existingUser.roll_no || existingProfile?.reg_no || '').trim().toUpperCase();

        // Mail ID (taken from JWT) and existing Roll Number cannot be modified by students after registration
        if (req.user.role !== 'admin' && lockedRoll && cleanRoll && cleanRoll !== lockedRoll) {
            return res.status(403).json({
                message: 'Mail ID and Roll Number are locked and cannot be modified after account creation.'
            });
        }

        const effectiveRoll = (req.user.role !== 'admin' && lockedRoll) ? lockedRoll : (cleanRoll || lockedRoll || null);

        if (existingProfile) {
            const updateQuery = `
                UPDATE student_profiles
                SET student_name = ?, reg_no = ?, user_type = ?, college_name = ?, department = ?, year = ?, phone = ?, profile_photo = COALESCE(NULLIF(?, ''), profile_photo)
                WHERE email = ?
            `;
            await promiseDb.query(updateQuery, [
                student_name,
                effectiveRoll,
                cleanType,
                cleanCollege,
                department || null,
                year || null,
                phone || null,
                profile_photo,
                email
            ]);
        } else {
            const insertQuery = `
                INSERT INTO student_profiles
                (email, student_name, reg_no, user_type, college_name, department, year, phone, profile_photo)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `;
            await promiseDb.query(insertQuery, [
                email,
                student_name,
                effectiveRoll,
                cleanType,
                cleanCollege,
                department || null,
                year || null,
                phone || null,
                profile_photo || ''
            ]);
        }

        await promiseDb.query(
            'UPDATE users SET name = COALESCE(NULLIF(?, \'\'), name), roll_no = ?, user_type = ?, college_name = ? WHERE email = ?',
            [student_name || '', effectiveRoll, cleanType, cleanCollege, email]
        ).catch(() => {});

        if (cleanType === 'college_student' && cleanCollege && effectiveRoll) {
            await upsertCollegeStudentRecord({
                collegeName: cleanCollege,
                rollNo: effectiveRoll,
                studentName: student_name || existingUser.name || '',
                email,
                department: department || null,
                year: year || null,
                phone: phone || null,
                overwriteExisting: true,
            }).catch(() => {});
        }

        return res.json({
            message: existingProfile ? 'Profile updated successfully' : 'Profile created successfully',
            profile: {
                email,
                student_name: student_name || existingUser.name || '',
                reg_no: effectiveRoll || '',
                user_type: cleanType,
                college_name: cleanCollege || '',
                department: department || '',
                year: year || '',
                phone: phone || ''
            }
        });
    } catch (err) {
        console.error('Profile error:', err);
        return res.status(500).json({ message: 'Error saving profile' });
    }
});

// Fetch User Profile (Protected with ownership check)
app.get('/profile/:email', authenticateToken, async (req, res) => {
    const email = req.params.email;
    if (email !== req.user.email && req.user.role !== 'admin') {
        return res.status(403).json({ message: 'Forbidden: cannot access another student profile.' });
    }

    try {
        const [result] = await promiseDb.query(
            `SELECT
                u.email,
                COALESCE(NULLIF(p.student_name, ''), u.name) AS student_name,
                COALESCE(NULLIF(p.reg_no, ''), u.roll_no) AS reg_no,
                COALESCE(NULLIF(p.user_type, ''), u.user_type, 'college_student') AS user_type,
                COALESCE(NULLIF(p.college_name, ''), u.college_name) AS college_name,
                u.must_change_password,
                p.department,
                p.year,
                p.phone,
                p.profile_photo,
                p.updated_at
             FROM users u
             LEFT JOIN student_profiles p ON u.email = p.email
             WHERE u.email = ?
             LIMIT 1`,
            [email]
        );
        if (!result || result.length === 0) {
            return res.json({});
        }
        res.json(result[0]);
    } catch (err) {
        console.error('Profile fetch error:', err);
        return res.status(500).json({ message: 'Error fetching profile' });
    }
});

// ==========================================
// NOTIFICATIONS (STUDENT & BROADCAST)
// ==========================================

// Get notifications for logged in user (Direct + Broadcast)
app.get('/notifications', authenticateToken, async (req, res) => {
    const email = req.user.email;
    try {
        const [rows] = await promiseDb.query(`
            SELECT * FROM notifications
            WHERE recipient_email = ? OR recipient_email = 'ALL'
            ORDER BY created_at DESC
            LIMIT 30
        `, [email]);

        const unreadCount = rows.filter(n => !n.is_read).length;

        res.json({
            notifications: rows,
            unread_count: unreadCount
        });
    } catch (e) {
        console.error('Error fetching notifications:', e);
        res.status(500).json({ message: 'Error loading notifications' });
    }
});

// Mark single notification as read (only direct notifications owned by current user)
app.put('/notifications/:id/read', authenticateToken, async (req, res) => {
    const { id } = req.params;
    const notifId = parseInt(id, 10);
    if (!Number.isInteger(notifId) || notifId <= 0) {
        return res.status(400).json({ message: 'Invalid notification ID.' });
    }
    try {
        await promiseDb.query(
            'UPDATE notifications SET is_read = TRUE WHERE id = ? AND recipient_email = ?',
            [notifId, req.user.email]
        );
        res.json({ message: 'Notification marked as read' });
    } catch (e) {
        res.status(500).json({ message: 'Error updating notification' });
    }
});

// Mark all direct notifications as read for current user
app.put('/notifications/read-all', authenticateToken, async (req, res) => {
    const email = req.user.email;
    try {
        await promiseDb.query(
            'UPDATE notifications SET is_read = TRUE WHERE recipient_email = ?',
            [email]
        );
        res.json({ message: 'All notifications marked as read' });
    } catch (e) {
        res.status(500).json({ message: 'Error updating notifications' });
    }
});

// ==========================================
// ANNOUNCEMENTS (STUDENT FACING)
// ==========================================

// Get active announcements
app.get('/announcements', async (req, res) => {
    try {
        const [announcements] = await promiseDb.query(`
            SELECT * FROM announcements
            WHERE is_active = TRUE
            ORDER BY is_pinned DESC, created_at DESC
            LIMIT 20
        `);
        res.json(announcements);
    } catch (e) {
        console.error('Error fetching announcements:', e);
        res.status(500).json({ message: 'Error fetching announcements' });
    }
});

// ==========================================
// ADMIN PORTAL SERVICES (REQUIRE ADMIN)
// ==========================================

// 1. Admin Overview Stats
app.get('/admin/stats', authenticateToken, requireAdmin, async (req, res) => {
    try {
        // User statistics
        const [userCounts] = await promiseDb.query(`
            SELECT 
                COUNT(*) as total_users,
                SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved_users,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_users,
                SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) as suspended_users,
                SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) as admin_users,
                SUM(CASE WHEN role = 'student' THEN 1 ELSE 0 END) as student_users
            FROM users
        `);

        // Today's login stats
        const [loginCounts] = await promiseDb.query(`
            SELECT 
                COUNT(*) as total_logins,
                SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_logins,
                SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) as failed_logins
            FROM login_activity
            WHERE login_time >= CURDATE()
        `);

        // Total announcements, notifications, issues & leave requests
        const [announcementCount] = await promiseDb.query('SELECT COUNT(*) as count FROM announcements');
        const [notificationCount] = await promiseDb.query('SELECT COUNT(*) as count FROM notifications');
        const [issueStats] = await promiseDb.query(`
            SELECT
                COUNT(*) as total_issues,
                SUM(CASE WHEN status IN ('open', 'in_progress') THEN 1 ELSE 0 END) as open_issues
            FROM campus_issues
        `);
        const [leaveStats] = await promiseDb.query(`
            SELECT
                COUNT(*) as total_leaves,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_leaves
            FROM leave_requests
        `);

        // MongoDB stats (Uploads & Assessment Results)
        let mongoUploadCount = 0;
        let mongoAssessmentCount = 0;
        let mongoInteractionCount = 0;

        if (mongoDb) {
            try {
                mongoUploadCount = await mongoDb.collection('uploads').countDocuments();
                mongoAssessmentCount = await mongoDb.collection('assessment_results').countDocuments();
                mongoInteractionCount = await mongoDb.collection('recommendation_interactions').countDocuments();
            } catch (mErr) {
                console.warn('Mongo count warning:', mErr.message);
            }
        }

        res.json({
            users: userCounts[0] || {},
            today_logins: loginCounts[0] || {},
            counts: {
                announcements: announcementCount[0]?.count || 0,
                notifications: notificationCount[0]?.count || 0,
                total_issues: issueStats[0]?.total_issues || 0,
                open_issues: issueStats[0]?.open_issues || 0,
                total_leaves: leaveStats[0]?.total_leaves || 0,
                pending_leaves: leaveStats[0]?.pending_leaves || 0,
                uploads: mongoUploadCount,
                assessments: mongoAssessmentCount,
                recommendation_interactions: mongoInteractionCount
            }
        });
    } catch (e) {
        console.error('Error compiling admin stats:', e);
        res.status(500).json({ message: 'Error retrieving admin metrics' });
    }
});

// 2. Admin Users Management (with Profile join & search)
app.get('/admin/users', authenticateToken, requireAdmin, async (req, res) => {
    const { search, status, role } = req.query;

    try {
        let sql = `
            SELECT 
                u.id, u.name, u.email, u.roll_no,
                COALESCE(NULLIF(u.user_type, ''), p.user_type, 'college_student') AS user_type,
                COALESCE(NULLIF(u.college_name, ''), p.college_name) AS college_name,
                u.role, u.status, u.created_at, u.last_login,
                p.student_name, p.reg_no, p.department, p.year, p.phone, p.profile_photo
            FROM users u
            LEFT JOIN student_profiles p ON u.email = p.email
            WHERE 1=1
        `;
        const params = [];

        if (status && status !== 'all') {
            sql += ' AND u.status = ?';
            params.push(status);
        }

        if (role && role !== 'all') {
            sql += ' AND u.role = ?';
            params.push(role);
        }

        if (search && search.trim()) {
            sql += ' AND (u.name LIKE ? OR u.email LIKE ? OR u.college_name LIKE ? OR p.college_name LIKE ? OR p.reg_no LIKE ? OR p.department LIKE ?)';
            const q = `%${search.trim()}%`;
            params.push(q, q, q, q, q, q);
        }

        sql += ' ORDER BY u.created_at DESC';

        const [users] = await promiseDb.query(sql, params);
        res.json(users);
    } catch (e) {
        console.error('Error fetching admin users:', e);
        res.status(500).json({ message: 'Error loading users list' });
    }
});

// 3. Update User Status (Approve, Suspend, Pending, Reject)
app.put('/admin/users/:id/status', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;

    const validStatuses = ['approved', 'pending', 'suspended', 'rejected'];
    if (!validStatuses.includes(status)) {
        return res.status(400).json({ message: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
    }

    try {
        // Prevent modifying primary admin
        const [targetUser] = await promiseDb.query('SELECT email FROM users WHERE id = ?', [id]);
        if (!targetUser || targetUser.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        if (targetUser[0].email === PRIMARY_ADMIN_EMAIL) {
            return res.status(403).json({ message: 'The primary system administrator status cannot be altered.' });
        }

        await promiseDb.query('UPDATE users SET status = ? WHERE id = ?', [status, id]);
        res.json({ message: `User status successfully updated to ${status}.` });
    } catch (e) {
        console.error('Error updating status:', e);
        res.status(500).json({ message: 'Error updating user status' });
    }
});

// 4. Update User Role (Admin / College Management / Student)
app.put('/admin/users/:id/role', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;
    const { role } = req.body;

    if (!['admin', 'college', 'student'].includes(role)) {
        return res.status(400).json({ message: 'Role must be "admin", "college", or "student".' });
    }

    try {
        // Prevent demoting primary admin
        const [targetUser] = await promiseDb.query('SELECT email FROM users WHERE id = ?', [id]);
        if (!targetUser || targetUser.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        if (targetUser[0].email === PRIMARY_ADMIN_EMAIL && role !== 'admin') {
            return res.status(403).json({ message: 'Cannot demote primary administrator.' });
        }

        await promiseDb.query('UPDATE users SET role = ? WHERE id = ?', [role, id]);
        res.json({ message: `User role successfully updated to ${role}.` });
    } catch (e) {
        console.error('Error updating role:', e);
        res.status(500).json({ message: 'Error updating user role' });
    }
});

// 5. Delete User
app.delete('/admin/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;

    try {
        const [targetUser] = await promiseDb.query('SELECT email FROM users WHERE id = ?', [id]);
        if (!targetUser || targetUser.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        if (targetUser[0].email === PRIMARY_ADMIN_EMAIL) {
            return res.status(403).json({ message: 'Cannot delete the primary administrator account.' });
        }
        if (targetUser[0].email === req.user.email) {
            return res.status(403).json({ message: 'You cannot delete your own active administrator account.' });
        }

        const email = targetUser[0].email;
        await promiseDb.query('DELETE FROM student_profiles WHERE email = ?', [email]);
        await promiseDb.query('DELETE FROM users WHERE id = ?', [id]);

        res.json({ message: 'User and corresponding profile removed successfully.' });
    } catch (e) {
        console.error('Error deleting user:', e);
        res.status(500).json({ message: 'Error deleting user' });
    }
});

// 6. View Login Activity & Audit Logs
app.get('/admin/login-activity', authenticateToken, requireAdmin, async (req, res) => {
    const { status, search, limit = 100 } = req.query;

    try {
        let sql = 'SELECT * FROM login_activity WHERE 1=1';
        const params = [];

        if (status && status !== 'all') {
            sql += ' AND status = ?';
            params.push(status);
        }

        if (search && search.trim()) {
            sql += ' AND (email LIKE ? OR ip_address LIKE ?)';
            const q = `%${search.trim()}%`;
            params.push(q, q);
        }

        const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
        sql += ' ORDER BY login_time DESC LIMIT ?';
        params.push(parsedLimit);

        const [logs] = await promiseDb.query(sql, params);
        res.json(logs);
    } catch (e) {
        console.error('Error fetching login activity:', e);
        res.status(500).json({ message: 'Error retrieving login logs' });
    }
});

// Clear login activity
app.delete('/admin/login-activity/clear', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await promiseDb.query('TRUNCATE TABLE login_activity');
        res.json({ message: 'Login activity logs cleared successfully.' });
    } catch (e) {
        res.status(500).json({ message: 'Error clearing login logs' });
    }
});

// 7. Database Explorer: View Raw Data across MySQL and MongoDB
app.get('/admin/database-data', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const [users] = await promiseDb.query('SELECT id, name, email, role, status, created_at, last_login FROM users ORDER BY id DESC LIMIT 100');
        const [profiles] = await promiseDb.query('SELECT id, email, student_name, reg_no, department, year, phone FROM student_profiles ORDER BY id DESC LIMIT 100');
        const [logins] = await promiseDb.query('SELECT id, email, status, ip_address, user_agent, login_time FROM login_activity ORDER BY id DESC LIMIT 50');
        const [settings] = await promiseDb.query('SELECT * FROM system_settings');

        let mongoUploads = [];
        let mongoAssessments = [];
        let mongoInteractions = [];

        if (mongoDb) {
            try {
                mongoUploads = await mongoDb.collection('uploads').find({}).sort({ _id: -1 }).limit(50).toArray();
                mongoAssessments = await mongoDb.collection('assessment_results').find({}).sort({ _id: -1 }).limit(50).toArray();
                mongoInteractions = await mongoDb.collection('recommendation_interactions').find({}).sort({ _id: -1 }).limit(50).toArray();
            } catch (mErr) {
                console.warn('Mongo fetch warning:', mErr.message);
            }
        }

        res.json({
            mysql: {
                users,
                student_profiles: profiles,
                login_activity: logins,
                system_settings: settings
            },
            mongodb: {
                uploads: mongoUploads,
                assessment_results: mongoAssessments,
                recommendation_interactions: mongoInteractions
            }
        });
    } catch (e) {
        console.error('Error fetching database explorer data:', e);
        res.status(500).json({ message: 'Error retrieving database records' });
    }
});

// 8. Notifications Management
app.get('/admin/notifications', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const [notifications] = await promiseDb.query('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100');
        res.json(notifications);
    } catch (e) {
        res.status(500).json({ message: 'Error loading notifications history' });
    }
});

app.post('/admin/notifications', authenticateToken, requireAdmin, async (req, res) => {
    const { recipient_email, title, message, type = 'info' } = req.body;

    if (!recipient_email || !title || !message) {
        return res.status(400).json({ message: 'Recipient, title, and message are required.' });
    }

    try {
        const [result] = await promiseDb.query(`
            INSERT INTO notifications (sender_email, recipient_email, title, message, type)
            VALUES (?, ?, ?, ?, ?)
        `, [req.user.email || 'admin@synaptiq.edu', recipient_email, title, message, type]);

        res.status(201).json({
            message: recipient_email === 'ALL'
                ? 'Notification broadcasted to all students successfully!'
                : `Notification sent to ${recipient_email} successfully!`,
            id: result.insertId
        });
    } catch (e) {
        console.error('Error sending notification:', e);
        res.status(500).json({ message: 'Error dispatching notification' });
    }
});

app.delete('/admin/notifications/:id', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;
    try {
        await promiseDb.query('DELETE FROM notifications WHERE id = ?', [id]);
        res.json({ message: 'Notification removed successfully' });
    } catch (e) {
        res.status(500).json({ message: 'Error deleting notification' });
    }
});

// 9. Announcements Management
app.get('/admin/announcements', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const [announcements] = await promiseDb.query('SELECT * FROM announcements ORDER BY created_at DESC');
        res.json(announcements);
    } catch (e) {
        res.status(500).json({ message: 'Error loading announcements' });
    }
});

app.post('/admin/announcements', authenticateToken, requireAdmin, async (req, res) => {
    const { title, content, category = 'General', priority = 'medium', is_pinned = false, is_active = true } = req.body;

    if (!title || !content) {
        return res.status(400).json({ message: 'Title and content are required.' });
    }

    try {
        const author = req.user.name || 'Campus Admin';
        const [result] = await promiseDb.query(`
            INSERT INTO announcements (title, content, category, priority, is_pinned, is_active, author)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [title, content, category, priority, !!is_pinned, !!is_active, author]);

        res.status(201).json({
            message: 'Announcement published successfully!',
            id: result.insertId
        });
    } catch (e) {
        console.error('Error creating announcement:', e);
        res.status(500).json({ message: 'Error publishing announcement' });
    }
});

app.put('/admin/announcements/:id', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;
    const { title, content, category, priority, is_pinned, is_active } = req.body;

    try {
        await promiseDb.query(`
            UPDATE announcements
            SET title = ?, content = ?, category = ?, priority = ?, is_pinned = ?, is_active = ?
            WHERE id = ?
        `, [title, content, category, priority, !!is_pinned, !!is_active, id]);

        res.json({ message: 'Announcement updated successfully' });
    } catch (e) {
        console.error('Error updating announcement:', e);
        res.status(500).json({ message: 'Error updating announcement' });
    }
});

app.delete('/admin/announcements/:id', authenticateToken, requireAdmin, async (req, res) => {
    const { id } = req.params;
    try {
        await promiseDb.query('DELETE FROM announcements WHERE id = ?', [id]);
        res.json({ message: 'Announcement deleted successfully' });
    } catch (e) {
        res.status(500).json({ message: 'Error deleting announcement' });
    }
});

// 10. System Settings & Website Controls
app.get('/admin/settings', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const [settings] = await promiseDb.query('SELECT * FROM system_settings');
        res.json(settings);
    } catch (e) {
        res.status(500).json({ message: 'Error loading system settings' });
    }
});

app.put('/admin/settings', authenticateToken, requireAdmin, async (req, res) => {
    const { settings } = req.body; // Key-value object: { require_admin_approval: 'true', ... }

    if (!settings || typeof settings !== 'object') {
        return res.status(400).json({ message: 'Invalid settings payload.' });
    }

    try {
        for (const [key, val] of Object.entries(settings)) {
            await promiseDb.query(
                'UPDATE system_settings SET setting_value = ? WHERE setting_key = ?',
                [String(val), key]
            );
        }
        res.json({ message: 'System configuration settings updated successfully.' });
    } catch (e) {
        console.error('Error saving system settings:', e);
        res.status(500).json({ message: 'Error updating system settings' });
    }
});

const PORT = process.env.PORT || 5000;

// ==========================================
// STUDENT LEAVE REQUEST PORTAL & COLLEGE APPROVAL
// ==========================================

app.get('/leaves', authenticateToken, async (req, res) => {
    try {
        const [rows] = await promiseDb.query(
            'SELECT * FROM leave_requests WHERE student_email = ? ORDER BY created_at DESC',
            [req.user.email]
        );
        res.json(rows);
    } catch (e) {
        console.error('Error fetching student leave requests:', e);
        res.status(500).json({ message: 'Error loading leave requests' });
    }
});

app.post('/leaves', authenticateToken, async (req, res) => {
    const { leave_type = 'Personal', from_date, to_date, reason } = req.body;
    if (!from_date || !to_date || !reason || !reason.trim()) {
        return res.status(400).json({ message: 'Leave dates and reason are required.' });
    }

    const start = new Date(from_date);
    const end = new Date(to_date);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
        return res.status(400).json({ message: 'End date must be on or after the start date.' });
    }
    const totalDays = Math.max(1, Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1);

    try {
        const [profiles] = await promiseDb.query(
            'SELECT student_name, reg_no, department FROM student_profiles WHERE email = ?',
            [req.user.email]
        );
        const prof = profiles && profiles[0] ? profiles[0] : {};
        const studentName = prof.student_name || req.user.name || req.user.email.split('@')[0];
        const rollNo = req.user.roll_no || prof.reg_no || '';
        const department = prof.department || '';

        const [result] = await promiseDb.query(
            `INSERT INTO leave_requests
             (student_email, student_name, roll_no, department, leave_type, from_date, to_date, total_days, reason, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
            [req.user.email, studentName, rollNo, department, leave_type, from_date, to_date, totalDays, reason.trim()]
        );

        res.status(201).json({
            message: 'Leave request submitted to College Management.',
            id: result.insertId
        });
    } catch (e) {
        console.error('Error creating leave request:', e);
        res.status(500).json({ message: 'Error submitting leave request' });
    }
});

app.delete('/leaves/:id', authenticateToken, async (req, res) => {
    const leaveId = parseInt(req.params.id, 10);
    if (!Number.isInteger(leaveId) || leaveId <= 0) {
        return res.status(400).json({ message: 'Invalid leave request ID.' });
    }
    try {
        const [rows] = await promiseDb.query(
            'SELECT id, student_email, status FROM leave_requests WHERE id = ?',
            [leaveId]
        );
        if (!rows || rows.length === 0) {
            return res.status(404).json({ message: 'Leave request not found.' });
        }
        if (rows[0].student_email !== req.user.email && !['admin', 'college'].includes(req.user.role)) {
            return res.status(403).json({ message: 'Forbidden: cannot cancel another student leave request.' });
        }
        if (rows[0].status !== 'pending' && !['admin', 'college'].includes(req.user.role)) {
            return res.status(400).json({ message: 'Only pending leave requests can be cancelled.' });
        }
        await promiseDb.query('DELETE FROM leave_requests WHERE id = ?', [leaveId]);
        res.json({ message: 'Leave request cancelled.' });
    } catch (e) {
        res.status(500).json({ message: 'Error cancelling leave request' });
    }
});

app.get('/admin/leaves', authenticateToken, requireAdmin, async (req, res) => {
    const { status, search } = req.query;
    try {
        let sql = 'SELECT * FROM leave_requests WHERE 1=1';
        const params = [];
        if (status && status !== 'all') {
            sql += ' AND status = ?';
            params.push(status);
        }
        if (search && search.trim()) {
            const q = `%${search.trim()}%`;
            sql += ' AND (student_name LIKE ? OR student_email LIKE ? OR roll_no LIKE ? OR reason LIKE ?)';
            params.push(q, q, q, q);
        }
        sql += ' ORDER BY created_at DESC LIMIT 200';
        const [rows] = await promiseDb.query(sql, params);
        res.json(rows);
    } catch (e) {
        console.error('Error loading admin leaves:', e);
        res.status(500).json({ message: 'Error loading leave requests' });
    }
});

app.put('/admin/leaves/:id', authenticateToken, requireAdmin, async (req, res) => {
    const leaveId = parseInt(req.params.id, 10);
    const { status, reviewer_note = '' } = req.body;
    if (!Number.isInteger(leaveId) || leaveId <= 0) {
        return res.status(400).json({ message: 'Invalid leave request ID.' });
    }
    if (!['approved', 'rejected', 'pending'].includes(status)) {
        return res.status(400).json({ message: 'Status must be approved, rejected, or pending.' });
    }

    try {
        const [rows] = await promiseDb.query('SELECT * FROM leave_requests WHERE id = ?', [leaveId]);
        if (!rows || rows.length === 0) {
            return res.status(404).json({ message: 'Leave request not found.' });
        }
        const leave = rows[0];

        await promiseDb.query(
            `UPDATE leave_requests
             SET status = ?, reviewer_email = ?, reviewer_note = ?, reviewed_at = NOW()
             WHERE id = ?`,
            [status, req.user.email, reviewer_note.trim(), leaveId]
        );

        const fromLabel = leave.from_date instanceof Date ? leave.from_date.toISOString().slice(0, 10) : String(leave.from_date).slice(0, 10);
        const toLabel = leave.to_date instanceof Date ? leave.to_date.toISOString().slice(0, 10) : String(leave.to_date).slice(0, 10);
        await promiseDb.query(
            `INSERT INTO notifications (sender_email, recipient_email, title, message, type)
             VALUES (?, ?, ?, ?, ?)`,
            [
                req.user.email,
                leave.student_email,
                `Leave Request ${status.toUpperCase()}`,
                `Your ${leave.leave_type} leave (${fromLabel} to ${toLabel}) was ${status}.${reviewer_note.trim() ? ' Note: ' + reviewer_note.trim() : ''}`,
                status === 'approved' ? 'info' : 'warning'
            ]
        );

        res.json({ message: `Leave request marked as ${status}.` });
    } catch (e) {
        console.error('Error reviewing leave request:', e);
        res.status(500).json({ message: 'Error updating leave request' });
    }
});

// ==========================================
// CAMPUS ISSUES & HELPDESK PORTAL
// ==========================================

app.get('/issues', authenticateToken, async (req, res) => {
    try {
        const [rows] = await promiseDb.query(
            'SELECT * FROM campus_issues WHERE student_email = ? ORDER BY created_at DESC',
            [req.user.email]
        );
        res.json(rows);
    } catch (e) {
        res.status(500).json({ message: 'Error loading issues' });
    }
});

app.post('/issues', authenticateToken, async (req, res) => {
    const { title, category = 'Academic', priority = 'medium', description } = req.body;
    if (!title || !title.trim() || !description || !description.trim()) {
        return res.status(400).json({ message: 'Issue title and description are required.' });
    }

    try {
        const [profiles] = await promiseDb.query(
            'SELECT student_name, reg_no FROM student_profiles WHERE email = ?',
            [req.user.email]
        );
        const prof = profiles && profiles[0] ? profiles[0] : {};
        const studentName = prof.student_name || req.user.name || req.user.email.split('@')[0];
        const rollNo = req.user.roll_no || prof.reg_no || '';

        const [result] = await promiseDb.query(
            `INSERT INTO campus_issues
             (student_email, student_name, roll_no, title, category, priority, description, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`,
            [req.user.email, studentName, rollNo, title.trim(), category, priority, description.trim()]
        );

        res.status(201).json({
            message: 'Issue reported to College Management.',
            id: result.insertId
        });
    } catch (e) {
        console.error('Error submitting issue:', e);
        res.status(500).json({ message: 'Error submitting issue' });
    }
});

app.get('/admin/issues', authenticateToken, requireAdmin, async (req, res) => {
    const { status, priority, search } = req.query;
    try {
        let sql = 'SELECT * FROM campus_issues WHERE 1=1';
        const params = [];
        if (status && status !== 'all') {
            sql += ' AND status = ?';
            params.push(status);
        }
        if (priority && priority !== 'all') {
            sql += ' AND priority = ?';
            params.push(priority);
        }
        if (search && search.trim()) {
            const q = `%${search.trim()}%`;
            sql += ' AND (title LIKE ? OR description LIKE ? OR student_name LIKE ? OR student_email LIKE ? OR roll_no LIKE ?)';
            params.push(q, q, q, q, q);
        }
        sql += ' ORDER BY created_at DESC LIMIT 200';
        const [rows] = await promiseDb.query(sql, params);
        res.json(rows);
    } catch (e) {
        res.status(500).json({ message: 'Error loading campus issues' });
    }
});

app.put('/admin/issues/:id', authenticateToken, requireAdmin, async (req, res) => {
    const issueId = parseInt(req.params.id, 10);
    const { status, priority, resolution_note = '' } = req.body;
    if (!Number.isInteger(issueId) || issueId <= 0) {
        return res.status(400).json({ message: 'Invalid issue ID.' });
    }
    if (status && !['open', 'in_progress', 'resolved', 'closed'].includes(status)) {
        return res.status(400).json({ message: 'Invalid issue status.' });
    }

    try {
        const [rows] = await promiseDb.query('SELECT * FROM campus_issues WHERE id = ?', [issueId]);
        if (!rows || rows.length === 0) {
            return res.status(404).json({ message: 'Issue not found.' });
        }
        const issue = rows[0];
        const nextStatus = status || issue.status;
        const nextPriority = priority || issue.priority;

        await promiseDb.query(
            `UPDATE campus_issues
             SET status = ?, priority = ?, resolution_note = ?, resolved_by = ?
             WHERE id = ?`,
            [nextStatus, nextPriority, resolution_note.trim(), req.user.email, issueId]
        );

        await promiseDb.query(
            `INSERT INTO notifications (sender_email, recipient_email, title, message, type)
             VALUES (?, ?, ?, ?, ?)`,
            [
                req.user.email,
                issue.student_email,
                `Issue Update: ${issue.title}`,
                `Your reported issue status is now "${nextStatus}".${resolution_note.trim() ? ' College Note: ' + resolution_note.trim() : ''}`,
                nextStatus === 'resolved' ? 'info' : 'warning'
            ]
        );

        res.json({ message: `Issue updated to ${nextStatus}.` });
    } catch (e) {
        console.error('Error updating issue:', e);
        res.status(500).json({ message: 'Error updating issue' });
    }
});

app.delete('/admin/issues/:id', authenticateToken, requireAdmin, async (req, res) => {
    const issueId = parseInt(req.params.id, 10);
    if (!Number.isInteger(issueId) || issueId <= 0) {
        return res.status(400).json({ message: 'Invalid issue ID.' });
    }
    try {
        await promiseDb.query('DELETE FROM campus_issues WHERE id = ?', [issueId]);
        res.json({ message: 'Issue deleted.' });
    } catch (e) {
        res.status(500).json({ message: 'Error deleting issue' });
    }
});

// ==========================================
// PER-COLLEGE STUDENT DATABASES (ADMIN)
// ==========================================

// List colleges with student counts and department stats
app.get('/admin/colleges', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const [rosterStats] = await promiseDb.query(`
            SELECT
                college_name,
                COUNT(*) AS total_students,
                SUM(CASE WHEN UPPER(COALESCE(department, '')) = 'IT' THEN 1 ELSE 0 END) AS it_count,
                SUM(CASE WHEN UPPER(COALESCE(department, '')) = 'CSE' THEN 1 ELSE 0 END) AS cse_count,
                SUM(CASE WHEN UPPER(COALESCE(department, '')) = 'ECE' THEN 1 ELSE 0 END) AS ece_count,
                SUM(CASE WHEN UPPER(COALESCE(department, '')) = 'EEE' THEN 1 ELSE 0 END) AS eee_count,
                SUM(CASE WHEN UPPER(COALESCE(department, '')) = 'MECH' THEN 1 ELSE 0 END) AS mech_count
            FROM college_students
            GROUP BY college_name
            ORDER BY total_students DESC, college_name ASC
        `);

        const [accountCounts] = await promiseDb.query(`
            SELECT college_name, COUNT(*) AS registered_accounts
            FROM users
            WHERE college_name IS NOT NULL AND TRIM(college_name) != ''
            GROUP BY college_name
        `);

        const [collegeSecrets] = await promiseDb.query('SELECT college_name FROM colleges');
        const configuredColleges = new Set((collegeSecrets || []).map((c) => String(c.college_name || '').trim().toLowerCase()));

        const collegeMap = new Map();
        for (const row of rosterStats) {
            const key = row.college_name.toLowerCase();
            collegeMap.set(key, {
                college_name: row.college_name,
                total_students: Number(row.total_students) || 0,
                registered_accounts: 0,
                has_common_password: configuredColleges.has(key),
                departments: {
                    IT: Number(row.it_count) || 0,
                    CSE: Number(row.cse_count) || 0,
                    ECE: Number(row.ece_count) || 0,
                    EEE: Number(row.eee_count) || 0,
                    MECH: Number(row.mech_count) || 0,
                },
            });
        }

        for (const acc of accountCounts) {
            const key = String(acc.college_name || '').trim().toLowerCase();
            if (!key) continue;
            if (collegeMap.has(key)) {
                collegeMap.get(key).registered_accounts = Number(acc.registered_accounts) || 0;
            } else {
                collegeMap.set(key, {
                    college_name: acc.college_name,
                    total_students: 0,
                    registered_accounts: Number(acc.registered_accounts) || 0,
                    has_common_password: configuredColleges.has(key),
                    departments: { IT: 0, CSE: 0, ECE: 0, EEE: 0, MECH: 0 },
                });
            }
        }

        res.json(Array.from(collegeMap.values()));
    } catch (e) {
        console.error('Error loading colleges summary:', e);
        res.status(500).json({ message: 'Error loading per-college databases.' });
    }
});

// Configure or rotate the common default password for a college
app.post('/admin/colleges/common-password', authenticateToken, requireAdmin, async (req, res) => {
    const { college_name, common_password, reset_unmodified_students = true } = req.body;
    if (!college_name || !common_password) {
        return res.status(400).json({ message: 'College name and common password are required.' });
    }

    try {
        const cleanCollege = String(college_name).trim();
        const passwordHash = await resolveCollegePasswordHash({
            collegeName: cleanCollege,
            commonPassword: common_password,
            requirePassword: true,
        });

        const [rosterRows] = await promiseDb.query(
            'SELECT * FROM college_students WHERE LOWER(college_name) = LOWER(?)',
            [cleanCollege]
        );
        const provisioned = await provisionCollegeStudentLogins(rosterRows || [], passwordHash, {
            resetPendingPasswords: Boolean(reset_unmodified_students),
        });

        res.json({
            message: `Updated common password for ${cleanCollege} and synced ${provisioned} student login accounts.`,
            college_name: cleanCollege,
            synced_accounts: provisioned,
        });
    } catch (e) {
        const status = e.statusCode || 500;
        res.status(status).json({ message: e.message || 'Failed to update college common password.' });
    }
});

// Query student records for a selected college
app.get('/admin/college-students', authenticateToken, requireAdmin, async (req, res) => {
    const { college_name = '', department = 'all', year = 'all', search = '', limit = 200 } = req.query;

    try {
        let sql = 'SELECT * FROM college_students WHERE 1=1';
        const params = [];

        if (college_name && college_name.trim() && college_name.trim().toLowerCase() !== 'all') {
            sql += ' AND LOWER(college_name) = LOWER(?)';
            params.push(college_name.trim());
        }
        if (department && department !== 'all') {
            sql += ' AND UPPER(COALESCE(department, \'\')) = UPPER(?)';
            params.push(department.trim());
        }
        if (year && year !== 'all') {
            sql += ' AND LOWER(COALESCE(year, \'\')) = LOWER(?)';
            params.push(year.trim());
        }
        if (search && search.trim()) {
            const q = `%${search.trim()}%`;
            sql += ' AND (student_name LIKE ? OR roll_no LIKE ? OR email LIKE ? OR phone LIKE ?)';
            params.push(q, q, q, q);
        }

        const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 500);
        sql += ' ORDER BY college_name ASC, year ASC, roll_no ASC LIMIT ?';
        params.push(parsedLimit);

        const [rows] = await promiseDb.query(sql, params);
        res.json(rows || []);
    } catch (e) {
        console.error('Error querying college students:', e);
        res.status(500).json({ message: 'Error loading college student database.' });
    }
});

// Add or update a single student in a college's database + provision portal login with common college password
app.post('/admin/college-students', authenticateToken, requireAdmin, async (req, res) => {
    const {
        college_name,
        roll_no,
        student_name,
        email = '',
        department = 'IT',
        year = '1st Year',
        section = '',
        phone = '',
        cgpa = '',
        attendance_pct = '',
        status = 'active',
        common_password = '',
    } = req.body;

    if (!college_name || !roll_no || !student_name || !email) {
        return res.status(400).json({
            message: 'College name, roll number, student name, and campus email are required so the student can log in.'
        });
    }

    try {
        const cleanCollege = college_name.trim();
        const cleanRoll = roll_no.trim().toUpperCase();
        const cleanName = student_name.trim();
        const cleanEmail = email.trim().toLowerCase();

        const passwordHash = await resolveCollegePasswordHash({
            collegeName: cleanCollege,
            commonPassword: common_password,
            requirePassword: true,
        });

        await upsertCollegeStudentRecord({
            collegeName: cleanCollege,
            rollNo: cleanRoll,
            studentName: cleanName,
            email: cleanEmail,
            department: (department || 'IT').trim(),
            year: (year || '').trim() || null,
            section: (section || '').trim() || null,
            phone: (phone || '').trim() || null,
            cgpa: cgpa !== undefined && cgpa !== null ? String(cgpa).trim() : null,
            attendancePct: attendance_pct !== undefined && attendance_pct !== null ? String(attendance_pct).trim() : null,
            status: (status || 'active').trim(),
            overwriteExisting: true,
        });

        await provisionCollegeStudentLogins([
            {
                college_name: cleanCollege,
                roll_no: cleanRoll,
                student_name: cleanName,
                email: cleanEmail,
                department: (department || 'IT').trim(),
                year: (year || '').trim() || null,
                phone: (phone || '').trim() || null,
            },
        ], passwordHash);

        res.status(201).json({
            message: `Saved ${cleanRoll} to ${cleanCollege} database and provisioned login access with the college common password.`
        });
    } catch (e) {
        console.error('Error saving college student:', e);
        const statusCode = e.statusCode || 500;
        res.status(statusCode).json({ message: e.message || 'Error saving student record to college database.' });
    }
});

// Bulk CSV import for a college student database + batch common-password login provisioning
app.post('/admin/college-students/bulk', authenticateToken, requireAdmin, async (req, res) => {
    const { college_name = '', students = [], common_password = '' } = req.body;
    if (!Array.isArray(students) || students.length === 0) {
        return res.status(400).json({ message: 'Provide a non-empty students array for import.' });
    }
    if (students.length > 500) {
        return res.status(400).json({ message: 'Maximum 500 student rows per bulk upload batch.' });
    }

    const sanitized = [];
    const rosterObjects = [];
    for (const row of students) {
        const cName = String(row.college_name || college_name || '').trim();
        const rNo = String(row.roll_no || row.reg_no || '').trim().toUpperCase();
        const sName = String(row.student_name || row.name || '').trim();
        const sEmail = String(row.email || '').trim().toLowerCase();
        if (!cName || !rNo || !sName || !sEmail) continue;
        const dept = String(row.department || 'IT').trim() || 'IT';
        const yr = String(row.year || '').trim() || null;
        const sec = String(row.section || '').trim() || null;
        const ph = String(row.phone || '').trim() || null;
        sanitized.push([
            cName,
            rNo,
            sName,
            sEmail,
            dept,
            yr,
            sec,
            ph,
            row.cgpa !== undefined && row.cgpa !== null && String(row.cgpa).trim() !== '' ? String(row.cgpa).trim() : null,
            row.attendance_pct !== undefined && row.attendance_pct !== null && String(row.attendance_pct).trim() !== '' ? String(row.attendance_pct).trim() : null,
            String(row.status || 'active').trim() || 'active',
        ]);
        rosterObjects.push({
            college_name: cName,
            roll_no: rNo,
            student_name: sName,
            email: sEmail,
            department: dept,
            year: yr,
            phone: ph,
        });
    }

    if (sanitized.length === 0) {
        return res.status(400).json({ message: 'No valid student rows found (requires college_name, roll_no, student_name, and email).' });
    }

    try {
        // Resolve/store common password hash per distinct college in batch
        const hashByCollege = new Map();
        for (const obj of rosterObjects) {
            const key = obj.college_name.toLowerCase();
            if (!hashByCollege.has(key)) {
                const h = await resolveCollegePasswordHash({
                    collegeName: obj.college_name,
                    commonPassword: common_password,
                    requirePassword: true,
                });
                hashByCollege.set(key, h);
            }
        }

        const placeholders = sanitized.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const flatValues = sanitized.flat();

        if (db.dbDialect === 'postgres') {
            await promiseDb.query(
                `INSERT INTO college_students
                 (college_name, roll_no, student_name, email, department, year, section, phone, cgpa, attendance_pct, status)
                 VALUES ${placeholders}
                 ON CONFLICT (college_name, roll_no) DO UPDATE SET
                    student_name = EXCLUDED.student_name,
                    email = COALESCE(EXCLUDED.email, college_students.email),
                    department = COALESCE(EXCLUDED.department, college_students.department),
                    year = COALESCE(EXCLUDED.year, college_students.year),
                    section = COALESCE(EXCLUDED.section, college_students.section),
                    phone = COALESCE(EXCLUDED.phone, college_students.phone),
                    cgpa = COALESCE(EXCLUDED.cgpa, college_students.cgpa),
                    attendance_pct = COALESCE(EXCLUDED.attendance_pct, college_students.attendance_pct),
                    status = COALESCE(EXCLUDED.status, college_students.status),
                    updated_at = CURRENT_TIMESTAMP`,
                flatValues
            );
        } else {
            await promiseDb.query(
                `INSERT INTO college_students
                 (college_name, roll_no, student_name, email, department, year, section, phone, cgpa, attendance_pct, status)
                 VALUES ${placeholders}
                 ON DUPLICATE KEY UPDATE
                    student_name = VALUES(student_name),
                    email = COALESCE(VALUES(email), email),
                    department = COALESCE(VALUES(department), department),
                    year = COALESCE(VALUES(year), year),
                    section = COALESCE(VALUES(section), section),
                    phone = COALESCE(VALUES(phone), phone),
                    cgpa = COALESCE(VALUES(cgpa), cgpa),
                    attendance_pct = COALESCE(VALUES(attendance_pct), attendance_pct),
                    status = COALESCE(VALUES(status), status)`,
                flatValues
            );
        }

        for (const [key, h] of hashByCollege.entries()) {
            const batchForCollege = rosterObjects.filter((r) => r.college_name.toLowerCase() === key);
            await provisionCollegeStudentLogins(batchForCollege, h);
        }

        res.status(201).json({
            message: `Imported ${sanitized.length} student records and provisioned login accounts successfully.`,
            imported: sanitized.length,
        });
    } catch (e) {
        console.error('Bulk college student import error:', e);
        const statusCode = e.statusCode || 500;
        res.status(statusCode).json({ message: e.message || 'Error importing college student CSV batch.' });
    }
});

// Remove a student record from a college database
app.delete('/admin/college-students/:id', authenticateToken, requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ message: 'Invalid student record ID.' });
    }
    try {
        await promiseDb.query('DELETE FROM college_students WHERE id = ?', [id]);
        res.json({ message: 'Student record deleted from college database.' });
    } catch (e) {
        res.status(500).json({ message: 'Error deleting college student record.' });
    }
});

if (require.main === module) {
    app.listen(PORT, '0.0.0.0', () => {
        console.log(`Server running on port ${PORT}`);
    });
}

module.exports = app;
