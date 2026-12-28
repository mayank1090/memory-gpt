const mongoose = require('mongoose');

const MessageSchema = new mongoose.Schema(
  {
    chat: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Chat',
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    role: {
      type: String,
      enum: ['user', 'system', 'model'],
      required: true,
    },
    // How many vectors (chunks) were stored for this message, so they can be
    // deleted by id when the chat is deleted.
    vectorCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

MessageSchema.index({ chat: 1, user: 1, createdAt: -1 });

const MessageModel = mongoose.models.Message || mongoose.model('Message', MessageSchema);

module.exports = MessageModel;
