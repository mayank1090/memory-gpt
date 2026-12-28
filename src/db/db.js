const mongoose = require('mongoose');

/** Connects or throws. The server must not start without a database. */
async function connectDB(uri = process.env.MONGO_URI) {
  if (!uri) throw new Error('MONGO_URI is not set');
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  console.log('MongoDB connected');
}

module.exports = connectDB;
