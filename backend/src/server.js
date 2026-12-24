import http from 'http';
import { Server } from 'socket.io';
import dotenv from 'dotenv';
import app from './app.js';
import connectDB from './config/db.js';
import { setupSocket } from './sockets/collabSocket.js';

dotenv.config();

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_URL || '*',
    methods: ['GET', 'POST'],
  },
});

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

setupSocket(io);

connectDB().then(() => {
  server.listen(PORT, () => {
    console.log(`Server + Socket.io running on port ${PORT}`);
  });
});