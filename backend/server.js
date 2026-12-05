require('dotenv').config();
const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { MongoClient, ObjectId } = require('mongodb');

const app = express();
const SECRET_KEY = process.env.JWT_SECRET;
if (!SECRET_KEY) {
    console.error('FATAL: JWT_SECRET environment variable is required.');
    process.exit(1);
}
const MYSQL_PASSWORD = process.env.MYSQL_PASSWORD;
if (MYSQL_PASSWORD === undefined || MYSQL_PASSWORD === '') {
    console.error('FATAL: MYSQL_PASSWORD environment variable is required.');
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

const MYSQL_SSL_ENABLED = String(process.env.MYSQL_SSL || '').trim().toLowerCase() === 'true';

// MySQL Connection Pool for high performance and auto-reconnect
const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || 'localhost',
    port: process.env.MYSQL_PORT ? parseInt(process.env.MYSQL_PORT, 10) : 3306,
    user: process.env.MYSQL_USER || 'root',
    password: MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE || 'campus',
    ...(MYSQL_SSL_ENABLED ? {
        ssl: {
            minVersion: 'TLSv1.2',
            rejectUnauthorized: String(process.env.MYSQL_SSL_REJECT_UNAUTHORIZED || 'true').trim().toLowerCase() !== 'false'
        }
    } : {}),
    waitForConnections: true,
    connectionLimit: 15,
    queueLimit: 0
});

const promiseDb = pool.promise();

// Ensure full schema + portal tables exist on fresh cloud or existing MySQL instances
const ensurePortalSchema = async () => {
    try {
        await promiseDb.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL UNIQUE,
                roll_no VARCHAR(100) NULL UNIQUE,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(20) DEFAULT 'student',
                status VARCHAR(20) DEFAULT 'approved',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                last_login TIMESTAMP NULL
            )
        `);
        await promiseDb.query(`
            CREATE TABLE IF NOT EXISTS student_profiles (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL UNIQUE,
                student_name VARCHAR(255),
                reg_no VARCHAR(100),
                department VARCHAR(100),
                year VARCHAR(50),
                phone VARCHAR(50),
                profile_photo LONGTEXT,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (email) REFERENCES users(email) ON DELETE CASCADE
            )
        `);
        await promiseDb.query(`
            CREATE TABLE IF NOT EXISTS login_activity (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NULL,
                email VARCHAR(255) NOT NULL,
                ip_address VARCHAR(100) NULL,
                user_agent TEXT NULL,
                status VARCHAR(50) NOT NULL DEFAULT 'success',
                login_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_login_email_time (email, login_time)
            )
        `);
        await promiseDb.query(`
            CREATE TABLE IF NOT EXISTS notifications (
                id INT AUTO_INCREMENT PRIMARY KEY,
                sender_email VARCHAR(255) DEFAULT 'admin@synaptiq.edu',
                recipient_email VARCHAR(255) NOT NULL,
                title VARCHAR(255) NOT NULL,
                message TEXT NOT NULL,
                type VARCHAR(50) DEFAULT 'info',
                is_read BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_notif_recipient_created (recipient_email, created_at)
            )
        `);
        await promiseDb.query(`
            CREATE TABLE IF NOT EXISTS announcements (
                id INT AUTO_INCREMENT PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                content TEXT NOT NULL,
                category VARCHAR(100) DEFAULT 'General',
                priority VARCHAR(20) DEFAULT 'medium',
                is_pinned BOOLEAN DEFAULT FALSE,
                is_active BOOLEAN DEFAULT TRUE,
                author VARCHAR(255) DEFAULT 'Campus Admin',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        await promiseDb.query(`
            CREATE TABLE IF NOT EXISTS system_settings (
                setting_key VARCHAR(100) PRIMARY KEY,
                setting_value VARCHAR(255) NOT NULL,
                description VARCHAR(255) NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        const [cols] = await promiseDb.query("SHOW COLUMNS FROM users LIKE 'roll_no'");
        if (!cols || cols.length === 0) {
            await promiseDb.query("ALTER TABLE users ADD COLUMN roll_no VARCHAR(100) NULL UNIQUE AFTER email");
            console.log('Added roll_no column to users table');
        }
        const [photoCol] = await promiseDb.query("SHOW COLUMNS FROM student_profiles LIKE 'profile_photo'");
        if (photoCol && photoCol[0] && String(photoCol[0].Type).toLowerCase() !== 'longtext') {
            await promiseDb.query("ALTER TABLE student_profiles MODIFY COLUMN profile_photo LONGTEXT NULL");
            console.log('Upgraded student_profiles.profile_photo column to LONGTEXT');
        }
        const [phoneCol] = await promiseDb.query("SHOW COLUMNS FROM student_profiles LIKE 'phone'");
        if (phoneCol && phoneCol[0] && String(phoneCol[0].Type).toLowerCase() === 'varchar(20)') {
            await promiseDb.query("ALTER TABLE student_profiles MODIFY COLUMN phone VARCHAR(50) NULL");
        }
        await promiseDb.query(`
            CREATE TABLE IF NOT EXISTS campus_issues (
                id INT AUTO_INCREMENT PRIMARY KEY,
                student_email VARCHAR(255) NOT NULL,
                student_name VARCHAR(255),
                roll_no VARCHAR(100),
                title VARCHAR(255) NOT NULL,
                category VARCHAR(100) DEFAULT 'Academic',
                priority VARCHAR(20) DEFAULT 'medium',
                description TEXT NOT NULL,
                status VARCHAR(30) DEFAULT 'open',
                resolution_note TEXT NULL,
                resolved_by VARCHAR(255) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_issues_student_status (student_email, status)
            )
        `);
        await promiseDb.query(`
            CREATE TABLE IF NOT EXISTS leave_requests (
                id INT AUTO_INCREMENT PRIMARY KEY,
                student_email VARCHAR(255) NOT NULL,
                student_name VARCHAR(255),
                roll_no VARCHAR(100),
                department VARCHAR(100),
                leave_type VARCHAR(50) NOT NULL DEFAULT 'Personal',
                from_date DATE NOT NULL,
                to_date DATE NOT NULL,
                total_days INT DEFAULT 1,
                reason TEXT NOT NULL,
                status VARCHAR(30) DEFAULT 'pending',
                reviewer_email VARCHAR(255) NULL,
                reviewer_note TEXT NULL,
                reviewed_at TIMESTAMP NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_leaves_student_status (student_email, status)
            )
        `);
        await promiseDb.query(`
            INSERT IGNORE INTO system_settings (setting_key, setting_value, description) VALUES
            ('require_admin_approval', 'false', 'Require admin approval for new student registrations'),
            ('allow_signups', 'true', 'Allow public registration on signup page'),
            ('maintenance_mode', 'false', 'Put portal in maintenance mode (only admins can access)'),
            ('announcement_banner_enabled', 'true', 'Show announcements banner on student dashboard')
        `);
        if (process.env.ADMIN_SEED_PASSWORD) {
            const [existingAdmin] = await promiseDb.query("SELECT id FROM users WHERE email = ?", [PRIMARY_ADMIN_EMAIL]);
            if (!existingAdmin || existingAdmin.length === 0) {
                const adminHash = await bcrypt.hash(process.env.ADMIN_SEED_PASSWORD, 10);
                await promiseDb.query(
                    "INSERT INTO users (name, email, password, role, status) VALUES (?, ?, ?, 'admin', 'approved')",
                    [process.env.ADMIN_SEED_NAME || 'Campus Admin', PRIMARY_ADMIN_EMAIL, adminHash]
                );
                console.log('Seeded primary administrator account');
            }
        }
        await promiseDb.query(`
            INSERT INTO announcements (title, content, category, priority, is_pinned, is_active, author)
            SELECT 'Welcome to SYNAPTIQ Cloud Portal', 'Welcome to SYNAPTIQ! AI Campus Copilot, RAG syllabus assistant, leave requests, and campus issue helpdesk are online.', 'General', 'high', TRUE, TRUE, 'Chief Administrator'
            WHERE NOT EXISTS (SELECT 1 FROM announcements LIMIT 1)
        `);
    } catch (schemaErr) {
        console.warn('Portal schema migration warning:', schemaErr.message);
    }
};

// Check MySQL connection
pool.getConnection((err, conn) => {
    if (err) {
        console.error('Error connecting to MySQL database:', err);
    } else {
        console.log('Connected to MySQL database via connection pool');
        conn.release();
        ensurePortalSchema();
    }
});

// MongoDB Connection for Admin Data Viewer and File Stats
const mongoUri = process.env.MONGODB_URI || "mongodb://localhost:27017/";
const mongoClient = new MongoClient(mongoUri);
let mongoDb = null;

mongoClient.connect().then(() => {
    mongoDb = mongoClient.db(process.env.MONGODB_DB || "ai_campus");
    console.log("Connected to MongoDB for Admin data services");
}).catch(err => {
    console.warn("MongoDB connection warning in server.js:", err.message);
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
        res.status(200).json({ ok: true, service: 'synaptiq-node', mysql: 'connected', mongodb: mongoDb ? 'connected' : 'pending' });
    } catch (err) {
        res.status(503).json({ ok: false, service: 'synaptiq-node', error: err.message });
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

// Verify Token Endpoint
app.get('/verify-token', authenticateToken, (req, res) => {
    return res.status(200).json({ valid: true, user: req.user });
});

// Register / Signup
app.post('/signup', async (req, res) => {
    const { name, email, password, roll_no } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanRoll = (roll_no || '').trim().toUpperCase() || null;

    if (!name || !cleanEmail || !password) {
        return res.status(400).json({ message: 'Name, email, and password are required.' });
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

        const [result] = await promiseDb.query(
            'INSERT INTO users (name, email, roll_no, password, role, status) VALUES (?, ?, ?, ?, ?, ?)',
            [name.trim(), cleanEmail, cleanRoll, securepass, role, status]
        );

        if (cleanRoll) {
            await promiseDb.query(
                'INSERT IGNORE INTO student_profiles (email, student_name, reg_no) VALUES (?, ?, ?)',
                [cleanEmail, name.trim(), cleanRoll]
            );
        }

        if (status === 'pending') {
            return res.status(201).json({
                message: 'Account registered successfully! Your account is pending administrator approval before you can log in.',
                requiresApproval: true,
                user: { id: result.insertId, name: name.trim(), email: cleanEmail, roll_no: cleanRoll, role, status }
            });
        }

        // Auto-approved: issue JWT token
        const token = jwt.sign(
            { id: result.insertId, email: cleanEmail, roll_no: cleanRoll, name: name.trim(), role, status },
            SECRET_KEY,
            { expiresIn: "24h" }
        );

        return res.status(201).json({
            message: 'User registered successfully',
            token,
            user: { id: result.insertId, name: name.trim(), email: cleanEmail, roll_no: cleanRoll, role, status }
        });

    } catch (err) {
        console.error('Signup error:', err);
        return res.status(500).json({ message: 'Internal server error during registration.' });
    }
});

// Login (supports Email OR Roll Number + Password, plus Student / College portal separation)
app.post('/login', async (req, res) => {
    const { identifier, email, roll_no, password, portalType = 'student' } = req.body;
    const loginId = (identifier || email || roll_no || '').trim();

    if (!loginId || !password) {
        return res.status(400).json({ message: 'Please provide your email or roll number along with your password.' });
    }

    try {
        const [result] = await promiseDb.query(
            `SELECT u.*, p.reg_no
             FROM users u
             LEFT JOIN student_profiles p ON u.email = p.email
             WHERE LOWER(u.email) = LOWER(?)
                OR LOWER(COALESCE(u.roll_no, '')) = LOWER(?)
                OR LOWER(COALESCE(p.reg_no, '')) = LOWER(?)
             LIMIT 1`,
            [loginId, loginId, loginId]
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

        // Enforce College Management Portal access check when logging into the College portal
        if (portalType === 'college' && !['admin', 'college'].includes(user.role)) {
            await recordLoginActivity(user.email, 'college_portal_denied', user.id, req);
            return res.status(403).json({
                message: 'Access restricted to authorized College Management or Administrator accounts.'
            });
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

// ==========================================
// STUDENT PROFILES
// ==========================================

// Save or Update Student Profile (Protected)
app.post('/profile', authenticateToken, async (req, res) => {
    const {
        student_name,
        reg_no,
        department,
        year,
        phone,
        profile_photo
    } = req.body;

    const email = req.user.email || req.body.email;

    if (profile_photo && typeof profile_photo === 'string' && profile_photo.length > 5 * 1024 * 1024) {
        return res.status(413).json({ message: 'Avatar image payload is too large. Please select a smaller photo.' });
    }

    try {
        const [rows] = await promiseDb.query('SELECT id FROM student_profiles WHERE email = ?', [email]);

        const cleanRoll = (reg_no || '').trim().toUpperCase() || null;

        if (rows && rows.length > 0) {
            const updateQuery = `
                UPDATE student_profiles
                SET student_name = ?, reg_no = ?, department = ?, year = ?, phone = ?, profile_photo = COALESCE(NULLIF(?, ''), profile_photo)
                WHERE email = ?
            `;
            await promiseDb.query(updateQuery, [student_name, cleanRoll || reg_no, department, year, phone, profile_photo, email]);
        } else {
            const insertQuery = `
                INSERT INTO student_profiles
                (email, student_name, reg_no, department, year, phone, profile_photo)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `;
            await promiseDb.query(insertQuery, [email, student_name, cleanRoll || reg_no, department, year, phone, profile_photo || '']);
        }

        if (cleanRoll) {
            await promiseDb.query(
                'UPDATE users SET roll_no = ? WHERE email = ?',
                [cleanRoll, email]
            ).catch(() => {});
        }
        return res.json({ message: rows && rows.length > 0 ? 'Profile updated successfully' : 'Profile created successfully' });
    } catch (err) {
        console.error('Profile error:', err);
        return res.status(500).json({ message: 'Error saving profile' });
    }
});

// Fetch Student Profile (Protected with ownership check)
app.get('/profile/:email', authenticateToken, async (req, res) => {
    const email = req.params.email;
    if (email !== req.user.email && req.user.role !== 'admin') {
        return res.status(403).json({ message: 'Forbidden: cannot access another student profile.' });
    }

    try {
        const [result] = await promiseDb.query('SELECT * FROM student_profiles WHERE email = ?', [email]);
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
                u.id, u.name, u.email, u.roll_no, u.role, u.status, u.created_at, u.last_login,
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
            sql += ' AND (u.name LIKE ? OR u.email LIKE ? OR p.reg_no LIKE ? OR p.department LIKE ?)';
            const q = `%${search.trim()}%`;
            params.push(q, q, q, q);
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

        await promiseDb.query(
            `INSERT INTO notifications (sender_email, recipient_email, title, message, type)
             VALUES (?, ?, ?, ?, ?)`,
            [
                req.user.email,
                leave.student_email,
                `Leave Request ${status.toUpperCase()}`,
                `Your ${leave.leave_type} leave (${String(leave.from_date).slice(0, 10)} to ${String(leave.to_date).slice(0, 10)}) was ${status}.${reviewer_note.trim() ? ' Note: ' + reviewer_note.trim() : ''}`,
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

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
});
