const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    fullName: {
      firstName: { type: String, required: true, trim: true },
      lastName: { type: String, required: true, trim: true },
    },
    password: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

/** The only shape of a user that is ever sent to a client (no password hash). */
UserSchema.methods.toPublic = function toPublic() {
  return {
    id: String(this._id),
    email: this.email,
    fullName: {
      firstName: this.fullName?.firstName,
      lastName: this.fullName?.lastName,
    },
  };
};

const UserModel = mongoose.models.User || mongoose.model('User', UserSchema);

module.exports = UserModel;
