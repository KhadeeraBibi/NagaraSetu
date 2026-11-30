const jwt = require('jsonwebtoken');

module.exports = (req, res, next) => {
    // Look for the token in the headers
    const authHeader = req.header('Authorization');
    if (!authHeader) {
        return res.status(401).json({ message: "Access denied. No token provided." });
    }

    // The header is usually formatted as "Bearer <token>"
    const token = authHeader.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({ message: "Access denied. Invalid token format." });
    }

    try {
        // Verify the token using our secret key
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded; // Attach the user info (id, role) to the request
        next(); // Proceed to the actual route
    } catch (error) {
        res.status(401).json({ message: "Invalid or expired token." });
    }
};