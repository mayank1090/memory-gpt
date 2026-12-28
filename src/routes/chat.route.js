const express = require('express');
const authMiddleware = require('../middlewears/auth.middlewear');
const { messageLimiters } = require('../middlewears/rateLimit.middlewear');
const chat = require('../controllers/chat.controller');

const router = express.Router();

// Every chat route requires login and is scoped to req.user.
router.use(authMiddleware);

router.get('/', chat.listChats);
router.post('/', chat.createChat);
router.patch('/:id', chat.renameChat);
router.delete('/:id', chat.deleteChat);
router.get('/:id/messages', chat.listMessages);
router.post('/:id/messages', messageLimiters, chat.sendMessage);
router.post('/:id/messages/stream', messageLimiters, chat.streamMessage);

module.exports = router;
