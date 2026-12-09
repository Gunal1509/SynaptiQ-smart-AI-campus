const mysql = require('mysql2');
const { Pool, types } = require('pg');

// Ensure PostgreSQL COUNT(*) / SUM() (OID 20 INT8) parse to JS numbers like mysql2
types.setTypeParser(20, (val) => (val === null ? null : parseInt(val, 10)));

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const isPostgres = /^postgres(ql)?:\/\//i.test(DATABASE_URL);
const dbDialect = isPostgres ? 'postgres' : 'mysql';

/**
 * Replace '?' placeholders outside single-quoted SQL literals with $1, $2, ...
 * and adapt MySQL-specific idioms used in server.js for PostgreSQL compatibility.
 */
function translatePgQuery(rawSql) {
    let out = '';
    let idx = 1;
    let inSingleQuote = false;

    for (let i = 0; i < rawSql.length; i++) {
        const ch = rawSql[i];
        if (ch === "'") {
            out += ch;
            if (inSingleQuote && rawSql[i + 1] === "'") {
                out += "'";
                i++;
            } else {
                inSingleQuote = !inSingleQuote;
            }
            continue;
        }
        if (ch === '?' && !inSingleQuote) {
            out += `$${idx++}`;
        } else {
            out += ch;
        }
    }

    let sql = out.trim().replace(/;+\s*$/, '');
    const hadInsertIgnore = /\bINSERT\s+IGNORE\s+INTO\b/i.test(sql);
    if (hadInsertIgnore) {
        sql = sql.replace(/\bINSERT\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
        if (!/\bON\s+CONFLICT\b/i.test(sql)) {
            sql += ' ON CONFLICT DO NOTHING';
        }
    }

    sql = sql.replace(/\bCURDATE\(\)/gi, 'CURRENT_DATE');
    sql = sql.replace(/\bLIKE\s+(\$\d+)/gi, 'ILIKE $1');
    sql = sql.replace(/NULLIF\(\s*(\$\d+)\s*,\s*''\s*\)/gi, "NULLIF(CAST($1 AS TEXT), '')");

    if (/^TRUNCATE\s+TABLE\s+/i.test(sql) && !/\bRESTART\s+IDENTITY\b/i.test(sql)) {
        sql += ' RESTART IDENTITY';
    }

    const isPlainInsert = /^INSERT\s+INTO\s+/i.test(sql);
    if (
        isPlainInsert &&
        !hadInsertIgnore &&
        !/\bON\s+CONFLICT\b/i.test(sql) &&
        !/\bRETURNING\b/i.test(sql) &&
        !/\bINTO\s+system_settings\b/i.test(sql) &&
        !/\bSELECT\b/i.test(sql)
    ) {
        sql += ' RETURNING id';
    }

    return sql;
}

let pgPool = null;
let mysqlPromisePool = null;

if (isPostgres) {
    try {
        require('dns').setDefaultResultOrder('ipv4first');
    } catch (_) {
        // Ignore on runtimes that do not support setDefaultResultOrder
    }
    const rejectUnauthorized =
        String(process.env.PG_SSL_REJECT_UNAUTHORIZED || 'false').trim().toLowerCase() === 'true';
    const disableSsl = String(process.env.PG_SSL || '').trim().toLowerCase() === 'false';

    pgPool = new Pool({
        connectionString: DATABASE_URL,
        ssl: disableSsl ? false : { rejectUnauthorized },
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 15000,
    });

    pgPool.on('error', (err) => {
        console.warn('PostgreSQL idle client warning:', err.message);
    });
} else {
    const MYSQL_SSL_ENABLED = String(process.env.MYSQL_SSL || '').trim().toLowerCase() === 'true';
    const pool = mysql.createPool({
        host: process.env.MYSQL_HOST || 'localhost',
        port: process.env.MYSQL_PORT ? parseInt(process.env.MYSQL_PORT, 10) : 3306,
        user: process.env.MYSQL_USER || 'root',
        password: process.env.MYSQL_PASSWORD,
        database: process.env.MYSQL_DATABASE || 'campus',
        ...(MYSQL_SSL_ENABLED
            ? {
                  ssl: {
                      minVersion: 'TLSv1.2',
                      rejectUnauthorized:
                          String(process.env.MYSQL_SSL_REJECT_UNAUTHORIZED || 'true')
                              .trim()
                              .toLowerCase() !== 'false',
                  },
              }
            : {}),
        waitForConnections: true,
        connectionLimit: 15,
        queueLimit: 0,
    });
    mysqlPromisePool = pool.promise();
}

async function query(sql, params = []) {
    const normalizedParams = Array.isArray(params)
        ? params.map((v) => (v === undefined ? null : v))
        : [];

    if (isPostgres) {
        const pgSql = translatePgQuery(sql);
        const res = await pgPool.query(pgSql, normalizedParams);
        const command = String(res.command || '').toUpperCase();
        if (command === 'SELECT' || command === 'SHOW') {
            return [res.rows, res];
        }
        const meta = {
            insertId: res.rows && res.rows[0] && res.rows[0].id !== undefined ? res.rows[0].id : null,
            affectedRows: res.rowCount || 0,
        };
        return [meta, res];
    }

    return mysqlPromisePool.query(sql, normalizedParams);
}

async function initPostgresSchema({ bcrypt, primaryAdminEmail, adminSeedPassword, adminSeedName }) {
    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            email VARCHAR(255) NOT NULL UNIQUE,
            roll_no VARCHAR(100) NULL UNIQUE,
            user_type VARCHAR(30) DEFAULT 'college_student',
            college_name VARCHAR(255) NULL,
            password VARCHAR(255) NOT NULL,
            must_change_password BOOLEAN DEFAULT FALSE,
            role VARCHAR(20) DEFAULT 'student',
            status VARCHAR(20) DEFAULT 'approved',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            last_login TIMESTAMP NULL
        )
    `);
    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS student_profiles (
            id SERIAL PRIMARY KEY,
            email VARCHAR(255) NOT NULL UNIQUE,
            student_name VARCHAR(255),
            reg_no VARCHAR(100),
            user_type VARCHAR(30) DEFAULT 'college_student',
            college_name VARCHAR(255) NULL,
            department VARCHAR(100),
            year VARCHAR(50),
            phone VARCHAR(50),
            profile_photo TEXT,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (email) REFERENCES users(email) ON DELETE CASCADE
        )
    `);
    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS login_activity (
            id SERIAL PRIMARY KEY,
            user_id INT NULL,
            email VARCHAR(255) NOT NULL,
            ip_address VARCHAR(100) NULL,
            user_agent TEXT NULL,
            status VARCHAR(50) NOT NULL DEFAULT 'success',
            login_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_login_email_time ON login_activity (email, login_time)`);

    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS college_students (
            id SERIAL PRIMARY KEY,
            college_name VARCHAR(255) NOT NULL,
            roll_no VARCHAR(100) NOT NULL,
            student_name VARCHAR(255) NOT NULL,
            email VARCHAR(255) NULL,
            department VARCHAR(100) DEFAULT 'IT',
            year VARCHAR(50) NULL,
            section VARCHAR(50) NULL,
            phone VARCHAR(50) NULL,
            cgpa VARCHAR(20) NULL,
            attendance_pct VARCHAR(20) NULL,
            status VARCHAR(30) DEFAULT 'active',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (college_name, roll_no)
        )
    `);
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_college_students_college ON college_students (college_name, department)`);

    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS colleges (
            id SERIAL PRIMARY KEY,
            college_name VARCHAR(255) NOT NULL UNIQUE,
            common_password_hash VARCHAR(255) NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // Safe additive column migrations for existing PostgreSQL deployments
    await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS user_type VARCHAR(30) DEFAULT 'college_student'`);
    await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS college_name VARCHAR(255) NULL`);
    await pgPool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN DEFAULT FALSE`);
    await pgPool.query(`ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS user_type VARCHAR(30) DEFAULT 'college_student'`);
    await pgPool.query(`ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS college_name VARCHAR(255) NULL`);

    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS notifications (
            id SERIAL PRIMARY KEY,
            sender_email VARCHAR(255) DEFAULT 'admin@synaptiq.edu',
            recipient_email VARCHAR(255) NOT NULL,
            title VARCHAR(255) NOT NULL,
            message TEXT NOT NULL,
            type VARCHAR(50) DEFAULT 'info',
            is_read BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_notif_recipient_created ON notifications (recipient_email, created_at)`);

    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS announcements (
            id SERIAL PRIMARY KEY,
            title VARCHAR(255) NOT NULL,
            content TEXT NOT NULL,
            category VARCHAR(100) DEFAULT 'General',
            priority VARCHAR(20) DEFAULT 'medium',
            is_pinned BOOLEAN DEFAULT FALSE,
            is_active BOOLEAN DEFAULT TRUE,
            author VARCHAR(255) DEFAULT 'Campus Admin',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS system_settings (
            setting_key VARCHAR(100) PRIMARY KEY,
            setting_value VARCHAR(255) NOT NULL,
            description VARCHAR(255) NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS campus_issues (
            id SERIAL PRIMARY KEY,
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
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_issues_student_status ON campus_issues (student_email, status)`);

    await pgPool.query(`
        CREATE TABLE IF NOT EXISTS leave_requests (
            id SERIAL PRIMARY KEY,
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
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_leaves_student_status ON leave_requests (student_email, status)`);

    await pgPool.query(`
        INSERT INTO system_settings (setting_key, setting_value, description) VALUES
        ('require_admin_approval', 'false', 'Require admin approval for new student registrations'),
        ('allow_signups', 'true', 'Allow public registration on signup page'),
        ('maintenance_mode', 'false', 'Put portal in maintenance mode (only admins can access)'),
        ('announcement_banner_enabled', 'true', 'Show announcements banner on student dashboard')
        ON CONFLICT (setting_key) DO NOTHING
    `);

    if (adminSeedPassword) {
        const existing = await pgPool.query('SELECT id FROM users WHERE email = $1', [primaryAdminEmail]);
        if (!existing.rows || existing.rows.length === 0) {
            const hash = await bcrypt.hash(adminSeedPassword, 10);
            await pgPool.query(
                "INSERT INTO users (name, email, password, role, status) VALUES ($1, $2, $3, 'admin', 'approved')",
                [adminSeedName || 'Campus Admin', primaryAdminEmail, hash]
            );
            console.log('Seeded primary administrator account');
        }
    }

    const annCheck = await pgPool.query('SELECT 1 FROM announcements LIMIT 1');
    if (!annCheck.rows || annCheck.rows.length === 0) {
        await pgPool.query(
            `INSERT INTO announcements (title, content, category, priority, is_pinned, is_active, author)
             VALUES ($1, $2, 'General', 'high', TRUE, TRUE, 'Chief Administrator')`,
            [
                'Welcome to SYNAPTIQ Cloud Portal',
                'Welcome to SYNAPTIQ! AI Campus Copilot, RAG syllabus assistant, leave requests, and campus issue helpdesk are online.',
            ]
        );
    }
}

async function initMysqlSchema({ bcrypt, primaryAdminEmail, adminSeedPassword, adminSeedName }) {
    await mysqlPromisePool.query(`
        CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            email VARCHAR(255) NOT NULL UNIQUE,
            roll_no VARCHAR(100) NULL UNIQUE,
            user_type VARCHAR(30) DEFAULT 'college_student',
            college_name VARCHAR(255) NULL,
            password VARCHAR(255) NOT NULL,
            must_change_password BOOLEAN DEFAULT FALSE,
            role VARCHAR(20) DEFAULT 'student',
            status VARCHAR(20) DEFAULT 'approved',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            last_login TIMESTAMP NULL
        )
    `);
    await mysqlPromisePool.query(`
        CREATE TABLE IF NOT EXISTS student_profiles (
            id INT AUTO_INCREMENT PRIMARY KEY,
            email VARCHAR(255) NOT NULL UNIQUE,
            student_name VARCHAR(255),
            reg_no VARCHAR(100),
            user_type VARCHAR(30) DEFAULT 'college_student',
            college_name VARCHAR(255) NULL,
            department VARCHAR(100),
            year VARCHAR(50),
            phone VARCHAR(50),
            profile_photo LONGTEXT,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            FOREIGN KEY (email) REFERENCES users(email) ON DELETE CASCADE
        )
    `);
    await mysqlPromisePool.query(`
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
    await mysqlPromisePool.query(`
        CREATE TABLE IF NOT EXISTS college_students (
            id INT AUTO_INCREMENT PRIMARY KEY,
            college_name VARCHAR(255) NOT NULL,
            roll_no VARCHAR(100) NOT NULL,
            student_name VARCHAR(255) NOT NULL,
            email VARCHAR(255) NULL,
            department VARCHAR(100) DEFAULT 'IT',
            year VARCHAR(50) NULL,
            section VARCHAR(50) NULL,
            phone VARCHAR(50) NULL,
            cgpa VARCHAR(20) NULL,
            attendance_pct VARCHAR(20) NULL,
            status VARCHAR(30) DEFAULT 'active',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_college_roll (college_name, roll_no),
            INDEX idx_college_students_college (college_name, department)
        )
    `);
    await mysqlPromisePool.query(`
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
    await mysqlPromisePool.query(`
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
    await mysqlPromisePool.query(`
        CREATE TABLE IF NOT EXISTS colleges (
            id INT AUTO_INCREMENT PRIMARY KEY,
            college_name VARCHAR(255) NOT NULL UNIQUE,
            common_password_hash VARCHAR(255) NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
    await mysqlPromisePool.query(`
        CREATE TABLE IF NOT EXISTS system_settings (
            setting_key VARCHAR(100) PRIMARY KEY,
            setting_value VARCHAR(255) NOT NULL,
            description VARCHAR(255) NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);

    const [cols] = await mysqlPromisePool.query("SHOW COLUMNS FROM users LIKE 'roll_no'");
    if (!cols || cols.length === 0) {
        await mysqlPromisePool.query('ALTER TABLE users ADD COLUMN roll_no VARCHAR(100) NULL UNIQUE AFTER email');
    }
    const [userTypeCol] = await mysqlPromisePool.query("SHOW COLUMNS FROM users LIKE 'user_type'");
    if (!userTypeCol || userTypeCol.length === 0) {
        await mysqlPromisePool.query("ALTER TABLE users ADD COLUMN user_type VARCHAR(30) DEFAULT 'college_student' AFTER roll_no");
    }
    const [userCollegeCol] = await mysqlPromisePool.query("SHOW COLUMNS FROM users LIKE 'college_name'");
    if (!userCollegeCol || userCollegeCol.length === 0) {
        await mysqlPromisePool.query('ALTER TABLE users ADD COLUMN college_name VARCHAR(255) NULL AFTER user_type');
    }
    const [mustChangeCol] = await mysqlPromisePool.query("SHOW COLUMNS FROM users LIKE 'must_change_password'");
    if (!mustChangeCol || mustChangeCol.length === 0) {
        await mysqlPromisePool.query('ALTER TABLE users ADD COLUMN must_change_password BOOLEAN DEFAULT FALSE AFTER password');
    }
    const [profTypeCol] = await mysqlPromisePool.query("SHOW COLUMNS FROM student_profiles LIKE 'user_type'");
    if (!profTypeCol || profTypeCol.length === 0) {
        await mysqlPromisePool.query("ALTER TABLE student_profiles ADD COLUMN user_type VARCHAR(30) DEFAULT 'college_student' AFTER reg_no");
    }
    const [profCollegeCol] = await mysqlPromisePool.query("SHOW COLUMNS FROM student_profiles LIKE 'college_name'");
    if (!profCollegeCol || profCollegeCol.length === 0) {
        await mysqlPromisePool.query('ALTER TABLE student_profiles ADD COLUMN college_name VARCHAR(255) NULL AFTER user_type');
    }
    const [photoCol] = await mysqlPromisePool.query("SHOW COLUMNS FROM student_profiles LIKE 'profile_photo'");
    if (photoCol && photoCol[0] && String(photoCol[0].Type).toLowerCase() !== 'longtext') {
        await mysqlPromisePool.query('ALTER TABLE student_profiles MODIFY COLUMN profile_photo LONGTEXT NULL');
    }
    const [phoneCol] = await mysqlPromisePool.query("SHOW COLUMNS FROM student_profiles LIKE 'phone'");
    if (phoneCol && phoneCol[0] && String(phoneCol[0].Type).toLowerCase() === 'varchar(20)') {
        await mysqlPromisePool.query('ALTER TABLE student_profiles MODIFY COLUMN phone VARCHAR(50) NULL');
    }

    await mysqlPromisePool.query(`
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
    await mysqlPromisePool.query(`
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
    await mysqlPromisePool.query(`
        INSERT IGNORE INTO system_settings (setting_key, setting_value, description) VALUES
        ('require_admin_approval', 'false', 'Require admin approval for new student registrations'),
        ('allow_signups', 'true', 'Allow public registration on signup page'),
        ('maintenance_mode', 'false', 'Put portal in maintenance mode (only admins can access)'),
        ('announcement_banner_enabled', 'true', 'Show announcements banner on student dashboard')
    `);

    if (adminSeedPassword) {
        const [existingAdmin] = await mysqlPromisePool.query('SELECT id FROM users WHERE email = ?', [primaryAdminEmail]);
        if (!existingAdmin || existingAdmin.length === 0) {
            const adminHash = await bcrypt.hash(adminSeedPassword, 10);
            await mysqlPromisePool.query(
                "INSERT INTO users (name, email, password, role, status) VALUES (?, ?, ?, 'admin', 'approved')",
                [adminSeedName || 'Campus Admin', primaryAdminEmail, adminHash]
            );
            console.log('Seeded primary administrator account');
        }
    }

    await mysqlPromisePool.query(`
        INSERT INTO announcements (title, content, category, priority, is_pinned, is_active, author)
        SELECT 'Welcome to SYNAPTIQ Cloud Portal', 'Welcome to SYNAPTIQ! AI Campus Copilot, RAG syllabus assistant, leave requests, and campus issue helpdesk are online.', 'General', 'high', TRUE, TRUE, 'Chief Administrator'
        WHERE NOT EXISTS (SELECT 1 FROM announcements LIMIT 1)
    `);
}

async function initDatabase(options) {
    try {
        if (isPostgres) {
            await pgPool.query('SELECT 1');
            console.log('Connected to PostgreSQL database over TLS/pool');
            await initPostgresSchema(options);
        } else {
            await mysqlPromisePool.query('SELECT 1');
            console.log('Connected to MySQL database via connection pool');
            await initMysqlSchema(options);
        }
    } catch (err) {
        console.error(`Database initialization warning (${dbDialect}):`, err.message);
    }
}

module.exports = {
    dbDialect,
    isPostgres,
    query,
    initDatabase,
    translatePgQuery,
};
