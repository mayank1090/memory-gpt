const express = require('express');
const authMiddleware = require('../middlewears/auth.middlewear');
const chat = require('../controllers/chat.controller');

const router = express.Router();

// Every chat route requires login and is scoped to req.user.
router.use(authMiddleware);

router.get('/', chat.listChats);
router.post('/', chat.createChat);
router.patch('/:id', chat.renameChat);
router.delete('/:id', chat.deleteChat);
router.get('/:id/messages', chat.listMessages);
router.post('/:id/messages', chat.sendMessage);
router.post('/:id/messages/stream', chat.streamMessage);

module.exports = router;
