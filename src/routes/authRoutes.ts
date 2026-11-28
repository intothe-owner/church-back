import { Router, Request, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { User, Team, Group, AttendanceOption } from '../models';
import { authenticate } from '../middlewares/authMiddleware';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'cellReportSecret';
// 팀명 정규화 헬퍼 ("1" -> "1팀", "1팀" -> "1팀")
const normalizeTeamName = (raw?: unknown): string | null => {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return null;
  if (/^\d+$/.test(cleaned)) return `${cleaned}팀`;
  return cleaned;
};

// 3자리 구역번호에서 팀명 추출 헬퍼 ("211" -> "1팀", "232" -> "3팀")
const extractTeamFromGroupName = (groupName: string | null): string | null => {
  if (!groupName) return null;
  if (/^\d{3}$/.test(groupName)) {
    return `${groupName[1]}팀`;
  }
  return null;
};
// 1. 회원가입 API (POST /api/auth/signup)
router.post('/signup', async (req: Request, res: Response) => {
  try {
    const { name, phone, password, role, team_name, group_name } = req.body;

    const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
    if (!name?.trim() || cleanPhone.length < 10 || !password) {
      return res.status(400).json({ success: false, message: '필수 입력 항목을 확인해 주세요.' });
    }

    const existingUser = await User.findOne({ where: { phone: cleanPhone } });
    if (existingUser) {
      return res.status(400).json({ success: false, message: '이미 등록된 연락처입니다.' });
    }

    const validRoles = ['ADMIN', 'TEAM_LEADER', 'GROUP_LEADER'];
    const finalRole = validRoles.includes(role) ? role : 'GROUP_LEADER';

    // 구역명 정규화 ("211구역" -> "211")
    const normalizedGroupName =
      finalRole !== 'ADMIN' && group_name
        ? String(group_name).replace(/구역$/g, '').trim()
        : null;

    // 팀명 정규화 (직접 입력값 우선, 없으면 3자리 구역번호 두 번째 자리에서 자동 추출)
    const normalizedTeamName =
      finalRole === 'ADMIN'
        ? null
        : normalizeTeamName(team_name) || extractTeamFromGroupName(normalizedGroupName);

    if (finalRole === 'TEAM_LEADER' && !normalizedTeamName) {
      return res.status(400).json({ success: false, message: '담당 팀을 입력해 주세요.' });
    }
    if (finalRole === 'GROUP_LEADER' && !normalizedGroupName) {
      return res.status(400).json({ success: false, message: '담당 구역명을 입력해 주세요.' });
    }

    // 팀명이 있으면 teams 테이블에 자동 생성 (이미 있으면 유지)
    if (normalizedTeamName) {
      await Team.findOrCreate({
        where: { name: normalizedTeamName },
        defaults: { name: normalizedTeamName, isActive: true },
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await User.create({
      name: name.trim(),
      phone: cleanPhone,
      password: hashedPassword,
      role: finalRole,
      requestedTeamName: normalizedTeamName,
      requestedGroupName: normalizedGroupName,
      isApproved: false,
      isActive: true,
    });

    res.status(201).json({
      success: true,
      message: '회원가입이 완료되었습니다. 관리자 승인 후 로그인할 수 있습니다.',
    });
  } catch (error) {
    console.error('회원가입 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 2. 로그인 API (POST /api/auth/login)
router.post('/login', async (req: Request, res: Response) => {
  try {
    const { phone, password } = req.body;
    const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');

    if (!cleanPhone || !password) {
      return res.status(400).json({ success: false, message: '연락처와 비밀번호를 입력해 주세요.' });
    }

    const user = await User.findOne({
      where: { phone: cleanPhone },
      include: [
        { model: Team, as: 'leadingTeams', attributes: ['id', 'name'] },
        { model: Group, as: 'leadingGroups', attributes: ['id', 'name', 'teamId'] },
      ],
    });

    if (!user) {
      return res.status(401).json({ success: false, message: '연락처 또는 비밀번호가 일치하지 않습니다.' });
    }

    if (!user.getDataValue('isActive')) {
      return res.status(403).json({ success: false, message: '비활성화된 계정입니다. 관리자에게 문의하세요.' });
    }

    if (!user.getDataValue('isApproved')) {
      return res.status(403).json({
        success: false,
        message: '관리자 승인 대기 중입니다. 승인 완료 후 로그인할 수 있습니다.',
      });
    }

    const isMatch = await bcrypt.compare(password, user.getDataValue('password') as string);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: '연락처 또는 비밀번호가 일치하지 않습니다.' });
    }

    const userId = user.getDataValue('id');
    const userRole = user.getDataValue('role');
    const userName = user.getDataValue('name');

    const token = jwt.sign(
      {
        id: userId,
        phone: cleanPhone,
        name: userName,
        role: userRole,
      },
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.status(200).json({
      success: true,
      message: '로그인 성공',
      token,
      user: {
        id: userId,
        name: userName,
        phone: cleanPhone,
        role: userRole,
        requestedGroupName: user.getDataValue('requestedGroupName'),
        leadingTeams: user.getDataValue('leadingTeams') || [],
        leadingGroups: user.getDataValue('leadingGroups') || [],
      },
    });
  } catch (error) {
    console.error('로그인 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 3. 내 정보 조회 API (GET /api/auth/info)
router.get('/info', authenticate, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;

    const user = await User.findByPk(userId, {
      attributes: { exclude: ['password'] },
      include: [
        { model: Team, as: 'leadingTeams', attributes: ['id', 'name'] },
        { model: Group, as: 'leadingGroups', attributes: ['id', 'name', 'teamId'] },
      ],
    });

    if (!user) {
      return res.status(404).json({ success: false, message: '회원 정보를 찾을 수 없습니다.' });
    }

    res.status(200).json({ success: true, data: user });
  } catch (error) {
    console.error('내 정보 조회 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 4. 최초 임원(관리자) 생성 API (POST /api/auth/setup-admin)
router.post('/setup-admin', async (req: Request, res: Response) => {
  try {
    const adminCount = await User.count({ where: { role: 'ADMIN' } });
    if (adminCount > 0) {
      return res.status(403).json({ success: false, message: '이미 초기 관리자 계정이 존재합니다.' });
    }

    const { name, phone, password } = req.body;
    const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');

    if (!name?.trim() || cleanPhone.length < 10 || !password) {
      return res.status(400).json({ success: false, message: '이름, 연락처, 비밀번호를 모두 입력해 주세요.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await User.create({
      name: name.trim(),
      phone: cleanPhone,
      password: hashedPassword,
      role: 'ADMIN',
      isApproved: true,
      isActive: true,
    });

    res.status(201).json({ success: true, message: '최초 임원(관리자) 계정이 생성되었습니다.' });
  } catch (error) {
    console.error('초기 관리자 생성 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 4. 최초 임원(관리자) 존재 여부 확인 (GET /api/auth/check-admin)
router.get('/check-admin', async (_req: Request, res: Response) => {
  try {
    const adminCount = await User.count({ where: { role: 'ADMIN' } });
    res.status(200).json({ success: true, hasAdmin: adminCount > 0 });
  } catch (error) {
    console.error('관리자 확인 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 5. 최초 임원 생성 + 기본 출석 항목 자동 세팅 (POST /api/auth/setup-admin)
router.post('/setup-admin', async (req: Request, res: Response) => {
  try {
    const adminCount = await User.count({ where: { role: 'ADMIN' } });
    if (adminCount > 0) {
      return res.status(403).json({
        success: false,
        message: '이미 초기 관리자 계정이 존재합니다.',
      });
    }

    const { name, phone, password } = req.body;
    const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');

    if (!name?.trim() || cleanPhone.length < 10 || !password) {
      return res.status(400).json({
        success: false,
        message: '이름, 연락처, 비밀번호를 모두 입력해 주세요.',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await User.create({
      name: name.trim(),
      phone: cleanPhone,
      password: hashedPassword,
      role: 'ADMIN',
      isApproved: true,
      isActive: true,
    });

    // 출석 항목 테이블이 비어 있으면 기본 주일/수요 항목 자동 등록
    const optionCount = await AttendanceOption.count();
    if (optionCount === 0) {
      await AttendanceOption.bulkCreate([
        // 주일예배
        { dayType: 'SUN', label: '09:00', shortLabel: '9시', sortOrder: 1, isActive: true },
        { dayType: 'SUN', label: '정오', shortLabel: '정오', sortOrder: 2, isActive: true },
        { dayType: 'SUN', label: '15:00', shortLabel: '15시', sortOrder: 3, isActive: true },
        { dayType: 'SUN', label: '19:30', shortLabel: '19시반', sortOrder: 4, isActive: true },
        { dayType: 'SUN', label: '대면대체예배', shortLabel: '대면대체', sortOrder: 5, isActive: true },
        { dayType: 'SUN', label: '대체예배', shortLabel: '대체', sortOrder: 6, isActive: true },
        { dayType: 'SUN', label: '결석', shortLabel: '결석', sortOrder: 7, isActive: true },
        // 수요예배
        { dayType: 'WED', label: '정오', shortLabel: '정오', sortOrder: 1, isActive: true },
        { dayType: 'WED', label: '19:30', shortLabel: '19시반', sortOrder: 2, isActive: true },
        { dayType: 'WED', label: '21:00', shortLabel: '21시', sortOrder: 3, isActive: true },
        { dayType: 'WED', label: '줌 ON', shortLabel: '줌on', sortOrder: 4, isActive: true },
        { dayType: 'WED', label: '줌 OFF', shortLabel: '줌off', sortOrder: 5, isActive: true },
        { dayType: 'WED', label: '결석', shortLabel: '결석', sortOrder: 6, isActive: true },
      ]);
    }

    res.status(201).json({
      success: true,
      message: '최초 임원 계정 및 기본 출석 항목이 생성되었습니다.',
    });
  } catch (error) {
    console.error('초기 관리자 생성 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});
export default router;