const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const authMiddleware = require('../middleware/authMiddleware');
const requireRole = require('../middleware/roleMiddleware');

// 1. Get all Department Officers + their live active ticket workload
router.get('/', authMiddleware, requireRole('admin'), async (req, res) => {
    try {
        const [officers] = await db.query(`
            SELECT 
                u.id, 
                u.full_name, 
                u.email, 
                u.department, 
                u.created_at,
                COUNT(CASE WHEN c.status IN ('Assigned', 'In Progress', 'Disputed') THEN 1 END) AS active_tasks,
                COUNT(CASE WHEN c.status = 'Resolved' THEN 1 END) AS resolved_tasks
            FROM users u
            LEFT JOIN complaints c ON u.id = c.assigned_officer_id
            WHERE u.role = 'officer'
            GROUP BY u.id
            ORDER BY active_tasks ASC, u.full_name ASC
        `);

        res.status(200).json({ officers });
    } catch (error) {
        console.error('Fetch officers error:', error);
        res.status(500).json({ message: 'Error loading department officer roster.' });
    }
});

// 2. Provision a new Department Officer account
router.post('/', authMiddleware, requireRole('admin'), async (req, res) => {
    try {
        const { full_name, email, department, password } = req.body;

        if (!full_name || !email || !department || !password) {
            return res.status(400).json({ message: 'All fields (Name, Email, Department, and Password) are required.' });
        }

        if (password.length < 6) {
            return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
        }

        const normalizedEmail = email.trim().toLowerCase();

        // Prevent duplicate email accounts
        const [existing] = await db.query('SELECT id FROM users WHERE email = ?', [normalizedEmail]);
        if (existing.length > 0) {
            return res.status(400).json({ message: 'An account with this email already exists.' });
        }

        const salt = await bcrypt.genSalt(10);
        const passwordHash = await bcrypt.hash(password, salt);

        const [result] = await db.query(
            `INSERT INTO users (full_name, email, password_hash, role, department, is_verified) 
             VALUES (?, ?, ?, 'officer', ?, 1)`,
            [full_name.trim(), normalizedEmail, passwordHash, department.trim()]
        );

        res.status(201).json({
            message: `Officer "${full_name.trim()}" provisioned successfully! Ready for immediate task assignment.`,
            officer: {
                id: result.insertId,
                full_name: full_name.trim(),
                email: normalizedEmail,
                department: department.trim()
            }
        });
    } catch (error) {
        console.error('Create officer error:', error);
        res.status(500).json({ message: 'Server error while provisioning officer account.' });
    }
});

module.exports = router;