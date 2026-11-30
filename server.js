require('dotenv').config();
const express = require('express');
const db = require('./config/db');
const app = express();

app.use(express.static('public'));
app.use(express.json());

// Import Routes
const authRoutes = require('./routes/authRoutes');
const complaintRoutes = require('./routes/complaintRoutes');

// Use Routes
app.use('/api/auth', authRoutes);
app.use('/api/complaints', complaintRoutes);
app.use('/api/admin/officers', require('./routes/adminOfficerRoutes'));

app.get('/api/status', (req, res) => {
    res.json({ status: "Success", message: "NagaraSetu Backend is running" });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server is running at http://localhost:${PORT}`);
});