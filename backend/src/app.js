import express from  'express';
import cors from 'cors';
import helmet from 'helmet';
import authRoutes from './routes/authRoutes.js';
import workspaceRoutes from './routes/workspaceRoute.js';
import fileRoute from './routes/fileRoute.js';

const app=express();

app.use(helmet());
app.use(cors());
app.use(express.json());

app.get('/health',(req,res)=>{
    res.status(200).json({
        status:'sucess',
        message: 'server is healthy',
    });
});
app.use('/api/auth', authRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/files', fileRoute);

export default app;