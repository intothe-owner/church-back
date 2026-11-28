import { Router, Request, Response } from 'express';
import { Group, Member, Team } from '../models';
import { authenticate, AuthUserPayload } from '../middlewares/authMiddleware';
import { ensureLeaderInMembers } from '../lib/groupHelper';
const router = Router();

// 모든 구역원 API는 로그인 필수
router.use(authenticate);

// 프론트엔드(snake_case) 응답 변환 헬퍼
const serializeMember = (member: Member) => ({
  id: member.getDataValue('id'),
  group_id: member.getDataValue('groupId'),
  name: member.getDataValue('name'),
  phone: member.getDataValue('phone'),
  is_active: member.getDataValue('isActive'),
});

// 요청자가 접근/관리 가능한 구역 ID 확인 헬퍼
const resolveTargetGroupId = async (
  user: AuthUserPayload,
  requestedGroupId?: unknown,
  allowTeamReadOnly = false
): Promise<number | null> => {
  const parsedGroupId = requestedGroupId ? Number(requestedGroupId) : null;

  // 1. 특정 구역 ID가 전달된 경우 권한 확인
  if (parsedGroupId) {
    if (user.role === 'ADMIN') return parsedGroupId;

    const group = await Group.findByPk(parsedGroupId);
    if (!group) return null;

    // 본인 담당 구역인 경우
    if (group.getDataValue('leaderId') === user.id) return parsedGroupId;

    // 팀장이 자기 팀 소속 구역을 조회(GET)하는 경우 허용
    if (allowTeamReadOnly && user.role === 'TEAM_LEADER') {
      const teamId = group.getDataValue('teamId');
      if (teamId) {
        const team = await Team.findOne({ where: { id: teamId, leaderId: user.id } });
        if (team) return parsedGroupId;
      }
    }

    return null;
  }

  // 2. 구역 ID가 없으면 로그인한 유저가 담당하는 첫 번째 구역 반환
  const myGroup = await Group.findOne({
    where: { leaderId: user.id, isActive: true },
    order: [['id', 'ASC']],
  });

  return myGroup ? myGroup.getDataValue('id') : null;
};

// 특정 구역원 수정/삭제 권한 확인 헬퍼
const canManageMember = async (user: AuthUserPayload, member: Member): Promise<boolean> => {
  if (user.role === 'ADMIN') return true;
  const groupId = member.getDataValue('groupId');
  const group = await Group.findOne({ where: { id: groupId, leaderId: user.id } });
  return Boolean(group);
};

// 1. 구역원 목록 조회 (GET /api/members 또는 /api/members?groupId=1)
router.get('/', async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const targetGroupId = await resolveTargetGroupId(user, req.query.groupId, true);

    if (!targetGroupId) {
      return res.status(400).json({
        success: false,
        message: '조회할 수 있는 담당 구역이 없습니다.',
      });
    }
    const targetGroup = await Group.findByPk(targetGroupId);
    const groupLeaderId = targetGroup?.getDataValue('leaderId');
    if (groupLeaderId) {
    await ensureLeaderInMembers(targetGroupId, groupLeaderId);
    }
    const members = await Member.findAll({
      where: { groupId: targetGroupId, isActive: true },
      order: [['name', 'ASC'], ['id', 'ASC']],
    });

    res.status(200).json(members.map(serializeMember));
  } catch (error) {
    console.error('구역원 목록 조회 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 2. 구역원 등록 (POST /api/members)
router.post('/', async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const { name, phone, groupId } = req.body;

    const trimmedName = String(name || '').trim();
    const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');

    if (!trimmedName || cleanPhone.length < 10) {
      return res.status(400).json({
        success: false,
        message: '이름과 올바른 연락처를 입력해 주세요.',
      });
    }

    const targetGroupId = await resolveTargetGroupId(user, groupId, false);
    if (!targetGroupId) {
      return res.status(403).json({
        success: false,
        message: '구역원을 등록할 담당 구역 권한이 없습니다.',
      });
    }

    const created = await Member.create({
      groupId: targetGroupId,
      name: trimmedName,
      phone: cleanPhone,
      isActive: true,
    });

    res.status(201).json(serializeMember(created));
  } catch (error) {
    console.error('구역원 등록 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 3. 구역원 정보 수정 (PUT /api/members/:id)
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const memberId = Number(req.params.id);
    const { name, phone } = req.body;

    const member = await Member.findByPk(memberId);
    if (!member || !member.getDataValue('isActive')) {
      return res.status(404).json({ success: false, message: '구역원을 찾을 수 없습니다.' });
    }

    const hasPermission = await canManageMember(user, member);
    if (!hasPermission) {
      return res.status(403).json({ success: false, message: '수정 권한이 없습니다.' });
    }

    const trimmedName = String(name || '').trim();
    const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');

    if (!trimmedName || cleanPhone.length < 10) {
      return res.status(400).json({
        success: false,
        message: '이름과 올바른 연락처를 입력해 주세요.',
      });
    }

    await member.update({
      name: trimmedName,
      phone: cleanPhone,
    });

    res.status(200).json(serializeMember(member));
  } catch (error) {
    console.error('구역원 수정 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 4. 구역원 삭제 - 소프트 삭제 (DELETE /api/members/:id)
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const memberId = Number(req.params.id);

    const member = await Member.findByPk(memberId);
    if (!member || !member.getDataValue('isActive')) {
      return res.status(404).json({ success: false, message: '구역원을 찾을 수 없습니다.' });
    }

    const hasPermission = await canManageMember(user, member);
    if (!hasPermission) {
      return res.status(403).json({ success: false, message: '삭제 권한이 없습니다.' });
    }

    await member.update({ isActive: false });

    res.status(200).json({ success: true, message: '구역원이 삭제되었습니다.' });
  } catch (error) {
    console.error('구역원 삭제 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

export default router;