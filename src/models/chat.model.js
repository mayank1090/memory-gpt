const mongoose = require('mongoose');

const DEFAULT_CHAT_TITLE = 'New chat';

const ChatSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    title: {
      type: String,
      trim: true,
      maxlength: 100,
      default: DEFAULT_CHAT_TITLE,
    },
    // Bumped whenever a message is added; drives "newest first" in the sidebar.
    lastActivityAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

ChatSchema.index({ user: 1, lastActivityAt: -1 });

const ChatModel = mongoose.models.Chat || mongoose.model('Chat', ChatSchema);

module.exports = ChatModel;
module.exports.DEFAULT_CHAT_TITLE = DEFAULT_CHAT_TITLE;
