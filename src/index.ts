// src/index.ts
import express, { Request, Response, RequestHandler } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { sequelize } from './config/database';
import './models'; // 모델 및 관계 로드
import authRoutes from './routes/authRoutes';
import adminRoutes from './routes/adminRoutes';
import memberRoutes from './routes/memberRoutes';
import attendanceRoutes from './routes/attendanceRoutes';
dotenv.config();

const app = express();
const PORT = process.env.PORT || 4000;

// CORS 설정
const corsOptions: cors.CorsOptions = {
 origin: [
    'http://localhost:3000',
    'http://localhost:5173',
    'http://scjbumil.co.kr',
    'http://www.scjbumil.co.kr',
  ],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
};
app.use(cors(corsOptions));

// Body Parser 설정
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 헬스체크
app.get('/api/health', (_req: Request, res: Response) => {
  res.status(200).json({ success: true, message: 'cell-report API is running' });
});

// API 라우터 연결
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/attendances', attendanceRoutes);
// 추후 추가 예정:
// app.use('/api/admin', adminRoutes);
// app.use('/api/members', memberRoutes);
// app.use('/api/attendances', attendanceRoutes);

const syncOptions = process.env.NODE_ENV === 'production' ? {} : { alter: true };

// DB 동기화 및 서버 실행
sequelize
  .sync(syncOptions)
  .then(() => {
    console.log('✅ 데이터베이스 연결 및 테이블 동기화 완료');
    app.listen(PORT, () => {
      console.log(`🚀 Node.js Backend Server is running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error('❌ 데이터베이스 연결 실패:', error);
  });