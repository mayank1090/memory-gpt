const express = require('express');
const authMiddleware = require('../middlewears/auth.middlewear');
const { registerUser, loginUser, logoutUser, getMe } = require('../controllers/auth.controller');

const router = express.Router();

router.post('/register', registerUser);
router.post('/login', loginUser);
router.post('/logout', logoutUser);
router.get('/me', authMiddleware, getMe);

module.exports = router;
