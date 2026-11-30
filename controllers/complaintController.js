const db = require('../config/db');

function calculateSlaDeadline(priority) {
    const now = new Date();
    if (priority === 'Critical') {
        now.setHours(now.getHours() + 24); // 24 Hours
    } else if (priority === 'High') {
        now.setHours(now.getHours() + 72); // 3 Days
    } else {
        now.setDate(now.getDate() + 7); // 7 Days
    }
    return now;
}

// Automatically flag any overdue active complaints as SLA Escalated
async function runSlaEscalationCheck() {
    try {
        await db.query(`
            UPDATE complaints
            SET is_escalated = 1,
                escalated_at = COALESCE(escalated_at, NOW()),
                priority = 'Critical'
            WHERE status IN ('Pending', 'Assigned', 'In Progress', 'Disputed')
              AND deadline_at IS NOT NULL
              AND deadline_at < NOW()
              AND is_escalated = 0
        `);
    } catch (err) {
        console.error("SLA escalation check warning:", err.message);
    }
}

// Compute real-time ward-wise accountability statistics
async function getWardPerformanceStats() {
    const [rows] = await db.query(`
        SELECT 
            ward,
            COUNT(*) AS total,
            SUM(CASE WHEN status = 'Resolved' THEN 1 ELSE 0 END) AS resolved,
            SUM(CASE WHEN status IN ('Pending', 'Assigned', 'In Progress', 'Pending Verification', 'Disputed') THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN is_escalated = 1 AND status != 'Resolved' THEN 1 ELSE 0 END) AS escalated
        FROM complaints
        GROUP BY ward
        ORDER BY resolved DESC, total DESC
    `);

    return rows.map(r => {
        const total = Number(r.total || 0);
        const resolved = Number(r.resolved || 0);
        const rate = total > 0 ? Math.round((resolved / total) * 100) : 0;
        return {
            ward: r.ward,
            total,
            resolved,
            active: Number(r.active || 0),
            escalated: Number(r.escalated || 0),
            resolutionRate: rate
        };
    });
}

// ==========================================
// A. CITIZEN ENDPOINTS
// ==========================================

// 1. Submit a new complaint (with optional photographic evidence & SLA deadline)
exports.submitComplaint = async (req, res) => {
    try {
        const { title, description, category, ward, latitude, longitude } = req.body;
        const userId = req.user.id;
        const imageUrl = req.file ? `/uploads/${req.file.filename}` : null;

        if (!title || !description || !category || !latitude || !longitude) {
            return res.status(400).json({ message: "All fields and a pinned map location are required." });
        }

        let priority = 'Medium';
        if (category === 'Water' || category === 'Electricity') priority = 'High';
        const combinedText = `${title} ${description}`.toLowerCase();
        if (
            combinedText.includes('danger') ||
            combinedText.includes('accident') ||
            combinedText.includes('open drain') ||
            combinedText.includes('spark') ||
            combinedText.includes('collapse') ||
            combinedText.includes('live wire')
        ) {
            priority = 'Critical';
        }

        const deadlineAt = calculateSlaDeadline(priority);

        const insertQuery = `
            INSERT INTO complaints (user_id, title, description, category, ward, priority, latitude, longitude, image_url, status, upvotes, deadline_at, is_escalated) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 1, ?, 0)
        `;
        
        const [result] = await db.query(insertQuery, [
            userId,
            title.trim(),
            description.trim(),
            category,
            ward || 'Ward 95 - Shivajinagar',
            priority,
            latitude,
            longitude,
            imageUrl,
            deadlineAt
        ]);

        res.status(201).json({ 
            message: `Grievance #NAG-${result.insertId.toString().padStart(4, '0')} registered (${priority} Priority)${imageUrl ? ' with photo evidence' : ''}!`,
            complaintId: result.insertId
        });

    } catch (error) {
        console.error("Complaint submission error:", error);
        res.status(500).json({ message: "Server error while submitting complaint." });
    }
};

// 2. Get full dashboard statistics, user complaint history & ward performance
exports.getDashboardData = async (req, res) => {
    try {
        await runSlaEscalationCheck();
        const userId = req.user.id;

        const [myComplaints] = await db.query(`
            SELECT 
                c.id, c.title, c.description, c.category, c.ward, c.priority, c.status, 
                c.upvotes, c.latitude, c.longitude, c.image_url, c.resolution_image_url, 
                c.officer_remarks, c.dispute_reason, c.deadline_at, c.is_escalated, c.escalated_at,
                c.created_at, c.updated_at,
                o.full_name AS officer_name, o.department AS officer_department
            FROM complaints c
            LEFT JOIN users o ON c.assigned_officer_id = o.id
            WHERE c.user_id = ? 
            ORDER BY c.created_at DESC
        `, [userId]);

        const wardPerformance = await getWardPerformanceStats();

        res.status(200).json({
            myComplaints,
            latest: myComplaints.length > 0 ? myComplaints[0] : null,
            wardPerformance
        });

    } catch (error) {
        console.error("Dashboard data error:", error);
        res.status(500).json({ message: "Error fetching dashboard data." });
    }
};

// 3. Get all community complaints for the Live Map & Community Board
exports.getMapData = async (req, res) => {
    try {
        await runSlaEscalationCheck();
        const [complaints] = await db.query(`
            SELECT c.id, c.title, c.description, c.category, c.ward, c.priority, c.status, c.upvotes, c.latitude, c.longitude, c.image_url, c.resolution_image_url, c.is_escalated, c.created_at, u.full_name AS reporter_name
            FROM complaints c
            JOIN users u ON c.user_id = u.id
            ORDER BY c.is_escalated DESC, c.upvotes DESC, c.created_at DESC
        `);
        
        res.status(200).json(complaints);
    } catch (error) {
        console.error("Map data error:", error);
        res.status(500).json({ message: "Error fetching community map data." });
    }
};

// 4. Support / Upvote an existing community complaint
exports.upvoteComplaint = async (req, res) => {
    try {
        const complaintId = req.params.id;
        const userId = req.user.id;

        await db.query(
            'INSERT INTO complaint_upvotes (complaint_id, user_id) VALUES (?, ?)',
            [complaintId, userId]
        );

        await db.query(
            'UPDATE complaints SET upvotes = upvotes + 1 WHERE id = ?',
            [complaintId]
        );

        res.status(200).json({ message: "Support recorded! Community backing increases municipal priority." });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ message: "You have already supported this grievance." });
        }
        res.status(500).json({ message: "Error upvoting complaint." });
    }
};

// 5. Citizen Closed-Loop Verification (Confirm Resolution OR Dispute & Reopen)
exports.verifyResolution = async (req, res) => {
    try {
        const complaintId = req.params.id;
        const userId = req.user.id;
        const { action, dispute_reason } = req.body;

        const [rows] = await db.query('SELECT * FROM complaints WHERE id = ? AND user_id = ?', [complaintId, userId]);
        if (rows.length === 0) {
            return res.status(404).json({ message: "Complaint not found under your account." });
        }

        const complaint = rows[0];
        if (complaint.status !== 'Pending Verification') {
            return res.status(400).json({ message: "This complaint is not currently awaiting verification." });
        }

        if (action === 'confirm') {
            await db.query(
                "UPDATE complaints SET status = 'Resolved', dispute_reason = NULL, is_escalated = 0 WHERE id = ?",
                [complaintId]
            );
            return res.status(200).json({ message: `Thank you! Ticket #NAG-${complaintId.toString().padStart(4, '0')} is officially verified and closed.` });
        }

        if (action === 'dispute') {
            if (!dispute_reason || !dispute_reason.trim()) {
                return res.status(400).json({ message: "Please explain why the resolution is unsatisfactory before disputing." });
            }
            await db.query(
                "UPDATE complaints SET status = 'Disputed', dispute_reason = ?, is_escalated = 1, escalated_at = NOW(), priority = 'Critical' WHERE id = ?",
                [dispute_reason.trim(), complaintId]
            );
            return res.status(200).json({ message: `Dispute logged! Ticket #NAG-${complaintId.toString().padStart(4, '0')} has been reopened and auto-escalated to the Zonal Admin.` });
        }

        res.status(400).json({ message: "Invalid verification action." });
    } catch (error) {
        console.error("Verification error:", error);
        res.status(500).json({ message: "Server error processing resolution verification." });
    }
};

// 6. Public Transparency Stats for the Landing Page
exports.getPublicStats = async (req, res) => {
    try {
        const [[totals]] = await db.query(`
            SELECT 
                COUNT(*) AS total,
                SUM(CASE WHEN status = 'Resolved' THEN 1 ELSE 0 END) AS resolved,
                SUM(CASE WHEN status IN ('Pending', 'Assigned', 'In Progress', 'Pending Verification', 'Disputed') THEN 1 ELSE 0 END) AS active,
                COUNT(DISTINCT ward) AS wards
            FROM complaints
        `);

        res.status(200).json({
            total: Number(totals.total || 0),
            resolved: Number(totals.resolved || 0),
            active: Number(totals.active || 0),
            wards: Number(totals.wards || 0)
        });
    } catch (error) {
        res.status(500).json({ total: 0, resolved: 0, active: 0, wards: 0 });
    }
};

// ==========================================
// B. ADMINISTRATOR ENDPOINTS (RBAC Protected)
// ==========================================

// 7. Get Master Admin Overview (All Complaints + Officers List + Ward Analytics)
exports.getAdminOverview = async (req, res) => {
    try {
        await runSlaEscalationCheck();

        const [complaints] = await db.query(`
            SELECT 
                c.*, 
                u.full_name AS citizen_name, u.email AS citizen_email,
                o.full_name AS officer_name, o.department AS officer_department
            FROM complaints c
            JOIN users u ON c.user_id = u.id
            LEFT JOIN users o ON c.assigned_officer_id = o.id
            ORDER BY 
                c.is_escalated DESC,
                CASE WHEN c.status = 'Disputed' THEN 1
                     WHEN c.status = 'Pending' THEN 2
                     ELSE 3 END,
                c.upvotes DESC,
                c.created_at DESC
        `);

        const [officers] = await db.query(`
            SELECT id, full_name, email, department 
            FROM users 
            WHERE role = 'officer'
        `);

        const wardPerformance = await getWardPerformanceStats();

        res.status(200).json({ complaints, officers, wardPerformance });
    } catch (error) {
        console.error("Admin overview error:", error);
        res.status(500).json({ message: "Error loading admin command center data." });
    }
};

// 8. Admin Assigns or Re-Assigns Complaint to a Department Officer
exports.assignComplaint = async (req, res) => {
    try {
        const complaintId = req.params.id;
        const { officer_id, priority, admin_remarks } = req.body;

        if (!officer_id) {
            return res.status(400).json({ message: "Please select a Department Officer to assign." });
        }

        const effectivePriority = priority || 'Medium';
        const deadlineAt = calculateSlaDeadline(effectivePriority);

        await db.query(
            `UPDATE complaints 
             SET assigned_officer_id = ?, priority = ?, status = 'Assigned', deadline_at = ?, officer_remarks = COALESCE(?, officer_remarks)
             WHERE id = ?`,
            [officer_id, effectivePriority, deadlineAt, admin_remarks || null, complaintId]
        );

        res.status(200).json({ message: `Ticket #NAG-${complaintId.toString().padStart(4, '0')} assigned to field officer!` });
    } catch (error) {
        console.error("Assign complaint error:", error);
        res.status(500).json({ message: "Error assigning complaint." });
    }
};

// 9. Admin Rejects Fake / Duplicate / Out-of-Scope Complaint
exports.rejectComplaint = async (req, res) => {
    try {
        const complaintId = req.params.id;
        const { reason } = req.body;

        if (!reason || !reason.trim()) {
            return res.status(400).json({ message: "Please provide a clear rejection reason." });
        }

        await db.query(
            "UPDATE complaints SET status = 'Rejected', is_escalated = 0, officer_remarks = ? WHERE id = ?",
            [reason.trim(), complaintId]
        );

        res.status(200).json({ message: `Ticket #NAG-${complaintId.toString().padStart(4, '0')} marked as Rejected.` });
    } catch (error) {
        res.status(500).json({ message: "Error rejecting complaint." });
    }
};

// 10. Admin SLA Escalation / Breach Simulation Trigger
exports.escalateComplaint = async (req, res) => {
    try {
        const complaintId = req.params.id;
        await db.query(
            `UPDATE complaints 
             SET is_escalated = 1, 
                 escalated_at = NOW(), 
                 priority = 'Critical',
                 deadline_at = DATE_SUB(NOW(), INTERVAL 1 HOUR)
             WHERE id = ?`,
            [complaintId]
        );
        res.status(200).json({ message: `🚨 SLA Escalation triggered for #NAG-${complaintId.toString().padStart(4, '0')}! Priority elevated to CRITICAL.` });
    } catch (error) {
        res.status(500).json({ message: "Error escalating ticket." });
    }
};

// ==========================================
// C. DEPARTMENT OFFICER ENDPOINTS (RBAC Protected)
// ==========================================

// 11. Get Tasks Assigned to Logged-In Officer
exports.getOfficerTasks = async (req, res) => {
    try {
        await runSlaEscalationCheck();
        const officerId = req.user.id;
        const [tasks] = await db.query(`
            SELECT c.*, u.full_name AS citizen_name
            FROM complaints c
            JOIN users u ON c.user_id = u.id
            WHERE c.assigned_officer_id = ?
            ORDER BY 
                c.is_escalated DESC,
                CASE WHEN c.status = 'Disputed' THEN 1
                     WHEN c.status IN ('Assigned', 'In Progress') THEN 2
                     ELSE 3 END,
                c.deadline_at ASC
        `, [officerId]);

        res.status(200).json({ tasks });
    } catch (error) {
        console.error("Officer tasks error:", error);
        res.status(500).json({ message: "Error loading officer field tasks." });
    }
};

// 12. Officer Updates Progress or Uploads Mandatory Completion Evidence
exports.updateOfficerTask = async (req, res) => {
    try {
        const complaintId = req.params.id;
        const officerId = req.user.id;
        const { status, remarks } = req.body;
        const afterImageUrl = req.file ? `/uploads/${req.file.filename}` : null;

        const [rows] = await db.query(
            'SELECT * FROM complaints WHERE id = ? AND assigned_officer_id = ?',
            [complaintId, officerId]
        );

        if (rows.length === 0) {
            return res.status(404).json({ message: "Task not found or not assigned to your account." });
        }

        if (status === 'Return') {
            if (!remarks || !remarks.trim()) {
                return res.status(400).json({ message: "Please state why this ticket belongs to another department." });
            }
            await db.query(
                "UPDATE complaints SET status = 'Pending', assigned_officer_id = NULL, officer_remarks = ? WHERE id = ?",
                [`Returned by Officer: ${remarks.trim()}`, complaintId]
            );
            return res.status(200).json({ message: "Ticket returned to Zonal Admin for re-routing." });
        }

        if (status === 'In Progress') {
            await db.query(
                "UPDATE complaints SET status = 'In Progress', officer_remarks = ? WHERE id = ?",
                [remarks ? remarks.trim() : 'Field inspection completed; repair crew deployed.', complaintId]
            );
            return res.status(200).json({ message: "Status updated to In Progress. Citizen notified." });
        }

        if (status === 'Pending Verification') {
            if (!afterImageUrl) {
                return res.status(400).json({ message: "Anti-Phantom Closure Rule: You must upload an 'After' completion photo to request closure." });
            }
            await db.query(
                "UPDATE complaints SET status = 'Pending Verification', resolution_image_url = ?, officer_remarks = ?, dispute_reason = NULL WHERE id = ?",
                [afterImageUrl, remarks ? remarks.trim() : 'Work completed. Awaiting citizen verification.', complaintId]
            );
            return res.status(200).json({ message: "Completion photo uploaded! Ticket sent to citizen for final verification." });
        }

        res.status(400).json({ message: "Invalid status action." });
    } catch (error) {
        console.error("Officer update error:", error);
        res.status(500).json({ message: "Server error updating task." });
    }
};