const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const complaintController = require('../controllers/complaintController');
const authMiddleware = require('../middleware/authMiddleware');
const requireRole = require('../middleware/roleMiddleware');

// Ensure uploads directory exists
const uploadDir = path.join(__dirname, '..', 'public', 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
        const uniqueName = `evidence-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
        cb(null, uniqueName);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowed.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Only JPG, PNG, and WEBP image files are allowed.'));
        }
    }
});

const handlePhotoUpload = (req, res, next) => {
    upload.single('image')(req, res, (err) => {
        if (err) {
            return res.status(400).json({ message: err.message });
        }
        next();
    });
};

// 1. Public Route
router.get('/public-stats', complaintController.getPublicStats);

// 2. Citizen Routes
router.post('/submit', authMiddleware, handlePhotoUpload, complaintController.submitComplaint);
router.get('/dashboard-data', authMiddleware, complaintController.getDashboardData);
router.get('/map-data', authMiddleware, complaintController.getMapData);
router.post('/upvote/:id', authMiddleware, complaintController.upvoteComplaint);
router.post('/verify/:id', authMiddleware, complaintController.verifyResolution);

// 3. Administrator Routes (Strictly Protected by RBAC)
router.get('/admin/overview', authMiddleware, requireRole('admin'), complaintController.getAdminOverview);
router.post('/admin/assign/:id', authMiddleware, requireRole('admin'), complaintController.assignComplaint);
router.post('/admin/reject/:id', authMiddleware, requireRole('admin'), complaintController.rejectComplaint);
router.post('/admin/escalate/:id', authMiddleware, requireRole('admin'), complaintController.escalateComplaint);

// 4. Department Officer Routes (Strictly Protected by RBAC)
router.get('/officer/tasks', authMiddleware, requireRole('officer'), complaintController.getOfficerTasks);
router.post('/officer/update/:id', authMiddleware, requireRole('officer'), handlePhotoUpload, complaintController.updateOfficerTask);

module.exports = router;