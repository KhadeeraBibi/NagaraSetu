const db = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

function generateOTP() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

function logOtpToTerminal(email, otp) {
    console.log('\n==================================================');
    console.log('🔐 NAGARASETU CITIZEN OTP VERIFICATION (DEV MODE)');
    console.log(`📧 Email : ${email}`);
    console.log(`🔢 Code  : ${otp}`);
    console.log('==================================================\n');
}

// 1. REGISTER CITIZEN & GENERATE 6-DIGIT OTP
exports.register = async (req, res) => {
    try {
        const { full_name, email, password } = req.body;

        if (!full_name || !email || !password) {
            return res.status(400).json({ message: "Full name, email, and password are required." });
        }

        if (password.length < 6) {
            return res.status(400).json({ message: "Password must be at least 6 characters long." });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const otp = generateOTP();
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        // Check if email already exists
        const [existingUsers] = await db.query('SELECT * FROM users WHERE email = ?', [normalizedEmail]);

        if (existingUsers.length > 0) {
            const existing = existingUsers[0];
            if (existing.is_verified === 1) {
                return res.status(400).json({ message: "This email is already registered and verified. Please sign in." });
            }
            // User started registration earlier but never verified OTP — refresh their OTP
            await db.query(
                'UPDATE users SET full_name = ?, password_hash = ?, otp_code = ? WHERE id = ?',
                [full_name.trim(), hashedPassword, otp, existing.id]
            );
            logOtpToTerminal(normalizedEmail, otp);
            return res.status(200).json({
                message: "Verification OTP resent! Check your VS Code terminal for the 6-digit code.",
                requiresOtp: true,
                email: normalizedEmail
            });
        }

        // Public signup is strictly hardcoded to role = 'citizen'
        await db.query(
            'INSERT INTO users (full_name, email, password_hash, role, is_verified, otp_code) VALUES (?, ?, ?, ?, 0, ?)',
            [full_name.trim(), normalizedEmail, hashedPassword, 'citizen', otp]
        );

        logOtpToTerminal(normalizedEmail, otp);

        res.status(201).json({
            message: "Account created! Enter the 6-digit OTP printed in your VS Code terminal.",
            requiresOtp: true,
            email: normalizedEmail
        });

    } catch (error) {
        console.error("Registration error:", error);
        res.status(500).json({ message: "Server error occurred during registration." });
    }
};

// 2. VERIFY 6-DIGIT OTP & ISSUE SESSION TOKEN
exports.verifyOtp = async (req, res) => {
    try {
        const { email, otp } = req.body;

        if (!email || !otp) {
            return res.status(400).json({ message: "Email and 6-digit OTP are required." });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const [users] = await db.query('SELECT * FROM users WHERE email = ?', [normalizedEmail]);

        if (users.length === 0) {
            return res.status(404).json({ message: "Account not found. Please register first." });
        }

        const user = users[0];

        if (user.is_verified === 1) {
            return res.status(400).json({ message: "Account is already verified. Please log in." });
        }

        if (user.otp_code !== otp.trim()) {
            return res.status(400).json({ message: "Invalid OTP code. Check the terminal and try again." });
        }

        // Mark account verified and clear OTP
        await db.query('UPDATE users SET is_verified = 1, otp_code = NULL WHERE id = ?', [user.id]);

        const token = jwt.sign(
            { id: user.id, role: user.role },
            process.env.JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.status(200).json({
            message: "OTP verified successfully! Entering Citizen Portal...",
            token,
            user: {
                id: user.id,
                full_name: user.full_name,
                role: user.role
            }
        });

    } catch (error) {
        console.error("OTP verification error:", error);
        res.status(500).json({ message: "Server error verifying OTP." });
    }
};

// 3. UNIFIED LOGIN (CITIZENS, OFFICERS & ADMINS)
exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ message: "Email and password are required." });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const [users] = await db.query('SELECT * FROM users WHERE email = ?', [normalizedEmail]);

        if (users.length === 0) {
            return res.status(401).json({ message: "Invalid email or password." });
        }

        const user = users[0];

        const isMatch = await bcrypt.compare(password, user.password_hash);
        if (!isMatch) {
            return res.status(401).json({ message: "Invalid email or password." });
        }

        // Block unverified citizens and re-issue OTP
        if (user.is_verified === 0) {
            const freshOtp = generateOTP();
            await db.query('UPDATE users SET otp_code = ? WHERE id = ?', [freshOtp, user.id]);
            logOtpToTerminal(normalizedEmail, freshOtp);
            return res.status(403).json({
                message: "Your email is not verified yet. A new OTP has been printed in the terminal.",
                requiresOtp: true,
                email: normalizedEmail
            });
        }

        const token = jwt.sign(
            { id: user.id, role: user.role },
            process.env.JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.status(200).json({
            message: "Authentication successful!",
            token,
            user: {
                id: user.id,
                full_name: user.full_name,
                role: user.role
            }
        });

    } catch (error) {
        console.error("Login error:", error);
        res.status(500).json({ message: "Server error occurred during login." });
    }
};