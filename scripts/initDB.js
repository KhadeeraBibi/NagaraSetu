const db = require('../config/db');
const bcrypt = require('bcryptjs');

async function initializeDatabase() {
    try {
        console.log('⏳ Upgrading database schema for Phase 3 (SLA Auto-Escalation)...');

        // 1. Users Table
        await db.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                full_name VARCHAR(100) NOT NULL,
                email VARCHAR(100) UNIQUE NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                role ENUM('citizen', 'officer', 'admin') DEFAULT 'citizen',
                department VARCHAR(100) DEFAULT NULL,
                is_verified TINYINT(1) DEFAULT 1,
                otp_code VARCHAR(10) DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        const userAlterQueries = [
            "ALTER TABLE users ADD COLUMN department VARCHAR(100) DEFAULT NULL",
            "ALTER TABLE users ADD COLUMN is_verified TINYINT(1) DEFAULT 1",
            "ALTER TABLE users ADD COLUMN otp_code VARCHAR(10) DEFAULT NULL"
        ];
        for (const query of userAlterQueries) {
            try { await db.query(query); } catch (e) { /* Column already exists */ }
        }

        // 2. Complaints Table
        await db.query(`
            CREATE TABLE IF NOT EXISTS complaints (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                assigned_officer_id INT DEFAULT NULL,
                title VARCHAR(150) NOT NULL,
                description TEXT NOT NULL,
                category VARCHAR(50) NOT NULL,
                ward VARCHAR(100) DEFAULT 'Ward 95 - Shivajinagar',
                priority ENUM('Low', 'Medium', 'High', 'Critical') DEFAULT 'Medium',
                latitude DECIMAL(10, 8) NOT NULL,
                longitude DECIMAL(11, 8) NOT NULL,
                image_url VARCHAR(255) DEFAULT NULL,
                resolution_image_url VARCHAR(255) DEFAULT NULL,
                upvotes INT DEFAULT 1,
                status ENUM('Pending', 'Assigned', 'In Progress', 'Pending Verification', 'Resolved', 'Disputed', 'Rejected') DEFAULT 'Pending',
                officer_remarks TEXT DEFAULT NULL,
                dispute_reason TEXT DEFAULT NULL,
                deadline_at TIMESTAMP NULL DEFAULT NULL,
                is_escalated TINYINT(1) DEFAULT 0,
                escalated_at TIMESTAMP NULL DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);

        const complaintAlterQueries = [
            "ALTER TABLE complaints ADD COLUMN assigned_officer_id INT DEFAULT NULL",
            "ALTER TABLE complaints ADD COLUMN resolution_image_url VARCHAR(255) DEFAULT NULL",
            "ALTER TABLE complaints ADD COLUMN dispute_reason TEXT DEFAULT NULL",
            "ALTER TABLE complaints ADD COLUMN deadline_at TIMESTAMP NULL DEFAULT NULL",
            "ALTER TABLE complaints ADD COLUMN is_escalated TINYINT(1) DEFAULT 0",
            "ALTER TABLE complaints ADD COLUMN escalated_at TIMESTAMP NULL DEFAULT NULL",
            "ALTER TABLE complaints MODIFY COLUMN status ENUM('Pending', 'Assigned', 'In Progress', 'Pending Verification', 'Resolved', 'Disputed', 'Rejected') DEFAULT 'Pending'"
        ];
        for (const query of complaintAlterQueries) {
            try { await db.query(query); } catch (e) { /* Already applied */ }
        }

        // Backfill deadline_at for any legacy tickets that lacked one
        await db.query(`
            UPDATE complaints 
            SET deadline_at = DATE_ADD(created_at, INTERVAL 7 DAY) 
            WHERE deadline_at IS NULL
        `);

        // 3. Complaint Upvotes Table
        await db.query(`
            CREATE TABLE IF NOT EXISTS complaint_upvotes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                complaint_id INT NOT NULL,
                user_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY unique_vote (complaint_id, user_id),
                FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);

        // 4. Seed Official Pre-Provisioned Accounts (Admin & Department Officers)
        const salt = await bcrypt.genSalt(10);
        const adminHash = await bcrypt.hash('Admin@123', salt);
        const officerHash = await bcrypt.hash('Officer@123', salt);

        const officialAccounts = [
            {
                full_name: 'Zonal Commissioner (Admin)',
                email: 'admin@nagarasetu.gov.in',
                password_hash: adminHash,
                role: 'admin',
                department: 'Central Command & Zonal Control'
            },
            {
                full_name: 'Er. Karthik Hegde',
                email: 'roads.officer@nagarasetu.gov.in',
                password_hash: officerHash,
                role: 'officer',
                department: 'Roads, Footpaths & Streetlights'
            },
            {
                full_name: 'Er. Deepa Nair',
                email: 'civic.officer@nagarasetu.gov.in',
                password_hash: officerHash,
                role: 'officer',
                department: 'Sanitation, Water & Drainage'
            }
        ];

        for (const acc of officialAccounts) {
            const [existing] = await db.query('SELECT id FROM users WHERE email = ?', [acc.email]);
            if (existing.length === 0) {
                await db.query(
                    'INSERT INTO users (full_name, email, password_hash, role, department, is_verified) VALUES (?, ?, ?, ?, ?, 1)',
                    [acc.full_name, acc.email, acc.password_hash, acc.role, acc.department]
                );
                console.log(`👤 Provisioned ${acc.role.toUpperCase()}: ${acc.email}`);
            }
        }

        console.log('✅ Phase 3 database schema ready!');
        process.exit(0);
    } catch (error) {
        console.error('❌ Database migration error:', error.message);
        process.exit(1);
    }
}

initializeDatabase();