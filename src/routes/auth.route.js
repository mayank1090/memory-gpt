const express = require('express');
const authMiddleware = require('../middlewears/auth.middlewear');
const { authLimiter } = require('../middlewears/rateLimit.middlewear');
const { registerUser, loginUser, logoutUser, getMe } = require('../controllers/auth.controller');

const router = express.Router();

router.post('/register', authLimiter, registerUser);
router.post('/login', authLimiter, loginUser);
router.post('/logout', logoutUser);
router.get('/me', authMiddleware, getMe);

module.exports = router;
