import { Router, Request, Response } from 'express';
import { sequelize } from '../config/database';
import { User, Team, Group, AttendanceOption } from '../models';
import { authenticate, requireAdmin } from '../middlewares/authMiddleware';
import { ensureLeaderInMembers } from '../lib/groupHelper';
const router = Router();

// 모든 관리자 API는 로그인 + 임원(ADMIN) 권한 필수
router.use(authenticate, requireAdmin);

// 프론트엔드(snake_case) <-> DB(camelCase) 변환 헬퍼
const serializeOption = (opt: AttendanceOption) => ({
  id: opt.getDataValue('id'),
  day_type: opt.getDataValue('dayType'),
  label: opt.getDataValue('label'),
  short_label: opt.getDataValue('shortLabel'),
  sort_order: opt.getDataValue('sortOrder'),
  is_active: opt.getDataValue('isActive'),
});

// ==========================================
// 1. 출석 항목 관리 (주일 / 수요)
// ==========================================

// 1-1. 요일별 출석 항목 조회 (GET /api/admin/attendance-options?day_type=SUN|WED)
router.get('/attendance-options', async (req: Request, res: Response) => {
  try {
    const dayType = String(req.query.day_type || req.query.dayType || 'SUN').toUpperCase();
    if (!['SUN', 'WED'].includes(dayType)) {
      return res.status(400).json({ success: false, message: 'day_type은 SUN 또는 WED여야 합니다.' });
    }

    const options = await AttendanceOption.findAll({
      where: { dayType },
      order: [['sortOrder', 'ASC'], ['id', 'ASC']],
    });

    res.status(200).json(options.map(serializeOption));
  } catch (error) {
    console.error('출석 항목 조회 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 1-2. 출석 항목 단건 추가 (POST /api/admin/attendance-options)
router.post('/attendance-options', async (req: Request, res: Response) => {
  try {
    const { day_type, dayType, label, short_label, shortLabel, sort_order, sortOrder } = req.body;
    const finalDayType = String(day_type || dayType || '').toUpperCase();

    if (!['SUN', 'WED'].includes(finalDayType) || !label?.trim()) {
      return res.status(400).json({ success: false, message: '요일 구분과 항목명을 입력해 주세요.' });
    }

    const created = await AttendanceOption.create({
      dayType: finalDayType,
      label: label.trim(),
      shortLabel: (short_label || shortLabel || label).trim(),
      sortOrder: Number(sort_order ?? sortOrder ?? 0),
      isActive: true,
    });

    res.status(201).json(serializeOption(created));
  } catch (error) {
    console.error('출석 항목 추가 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 1-3. 출석 항목 일괄 수정/순서변경/활성화 (PUT /api/admin/attendance-options/bulk)
router.put('/attendance-options/bulk', async (req: Request, res: Response) => {
  const t = await sequelize.transaction();
  try {
    const { options } = req.body;
    if (!Array.isArray(options)) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'options 배열이 필요합니다.' });
    }

    for (const item of options) {
      if (!item.id) continue;
      await AttendanceOption.update(
        {
          label: String(item.label).trim(),
          shortLabel: String(item.short_label ?? item.shortLabel ?? item.label).trim(),
          sortOrder: Number(item.sort_order ?? item.sortOrder ?? 0),
          isActive: Boolean(item.is_active ?? item.isActive ?? true),
        },
        { where: { id: item.id }, transaction: t }
      );
    }

    await t.commit();
    res.status(200).json({ success: true, message: '출석 항목이 저장되었습니다.' });
  } catch (error) {
    await t.rollback();
    console.error('출석 항목 일괄 저장 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// ==========================================
// 2. 회원(임원/팀장/구역장) 승인 및 관리
// ==========================================

// 2-1. 회원 목록 조회 (GET /api/admin/users?isApproved=false)
router.get('/users', async (req: Request, res: Response) => {
  try {
    const whereClause: any = {};
    if (req.query.isApproved !== undefined) {
      whereClause.isApproved = req.query.isApproved === 'true';
    }

    const users = await User.findAll({
      where: whereClause,
      attributes: { exclude: ['password'] },
      include: [
        { model: Team, as: 'leadingTeams', attributes: ['id', 'name'] },
        { model: Group, as: 'leadingGroups', attributes: ['id', 'name', 'teamId'] },
      ],
      order: [['isApproved', 'ASC'], ['createdAt', 'DESC']],
    });

    res.status(200).json({ success: true, data: users });
  } catch (error) {
    console.error('회원 목록 조회 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 2-2. 회원 승인 + 직분/팀/구역 배정 (PATCH /api/admin/users/:id/approve)
router.patch('/users/:id/approve', async (req: Request, res: Response) => {
  const t = await sequelize.transaction();
  try {
    const userId = Number(req.params.id);
    const { isApproved = true, role, teamId, groupName } = req.body;

    const user = await User.findByPk(userId, { transaction: t });
    if (!user) {
      await t.rollback();
      return res.status(404).json({ success: false, message: '회원을 찾을 수 없습니다.' });
    }

    const finalRole =
      role && ['ADMIN', 'TEAM_LEADER', 'GROUP_LEADER'].includes(role)
        ? role
        : user.getDataValue('role');

    await user.update(
      { isApproved: Boolean(isApproved), role: finalRole },
      { transaction: t }
    );
    

    if (Boolean(isApproved) && finalRole !== 'ADMIN') {
      const targetGroupName = (groupName ?? user.getDataValue('requestedGroupName') ?? '')
        .toString()
        .replace(/구역$/g, '')
        .trim();

      // 1. 소속 팀 결정 (관리자 지정 teamId 우선 -> 없으면 신청 팀명 또는 구역번호 2번째 자리로 조회/생성)
      let resolvedTeamId: number | null = teamId ? Number(teamId) : null;

      if (!resolvedTeamId) {
        const autoTeamName =
          user.getDataValue('requestedTeamName') ||
          (/^\d{3}$/.test(targetGroupName) ? `${targetGroupName[1]}팀` : null);

        if (autoTeamName) {
          const [team] = await Team.findOrCreate({
            where: { name: autoTeamName },
            defaults: { name: autoTeamName, isActive: true },
            transaction: t,
          });
          resolvedTeamId = team.getDataValue('id');
        }
      }

      // 2. 팀장이면 해당 팀의 leaderId 자동 연결
      if (finalRole === 'TEAM_LEADER' && resolvedTeamId) {
        await Team.update(
          { leaderId: userId },
          { where: { id: resolvedTeamId }, transaction: t }
        );
      }

      // 3. 구역명이 있으면 구역 자동 생성 및 팀·구역장 매핑 (팀장 겸임 포함)
      if (targetGroupName) {
        const [group] = await Group.findOrCreate({
          where: { name: targetGroupName },
          defaults: {
            name: targetGroupName,
            teamId: resolvedTeamId,
            leaderId: userId,
            isActive: true,
          },
          transaction: t,
        });

        await group.update(
          {
            leaderId: userId,
            ...(resolvedTeamId ? { teamId: resolvedTeamId } : {}),
          },
          { transaction: t }
        );
        await ensureLeaderInMembers(group.getDataValue('id'), userId, t);
      }
    }

    await t.commit();
    res.status(200).json({ success: true, message: '회원 승인 및 팀·구역 배정이 완료되었습니다.' });
  } catch (error) {
    await t.rollback();
    console.error('회원 승인 오류:', error); 
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 2-3. 회원 활성/비활성 전환 (PATCH /api/admin/users/:id/status)
router.patch('/users/:id/status', async (req: Request, res: Response) => {
  try {
    const userId = Number(req.params.id);
    const { isActive } = req.body;

    const [updated] = await User.update(
      { isActive: Boolean(isActive) },
      { where: { id: userId } }
    );

    if (!updated) {
      return res.status(404).json({ success: false, message: '회원을 찾을 수 없습니다.' });
    }

    res.status(200).json({ success: true, message: '계정 상태가 변경되었습니다.' });
  } catch (error) {
    console.error('회원 상태 변경 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// ==========================================
// 3. 팀 및 구역 관리
// ==========================================

// 3-1. 팀 목록 조회 (GET /api/admin/teams)
router.get('/teams', async (_req: Request, res: Response) => {
  try {
    const teams = await Team.findAll({
      include: [
        { model: User, as: 'leader', attributes: ['id', 'name', 'phone'] },
        { model: Group, as: 'groups', attributes: ['id', 'name', 'leaderId'] },
      ],
      order: [['name', 'ASC']],
    });
    res.status(200).json({ success: true, data: teams });
  } catch (error) {
    console.error('팀 목록 조회 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 3-2. 팀 생성 (POST /api/admin/teams)
router.post('/teams', async (req: Request, res: Response) => {
  try {
    const { name, leaderId } = req.body;
    if (!name?.trim()) {
      return res.status(400).json({ success: false, message: '팀명을 입력해 주세요.' });
    }

    const team = await Team.create({
      name: name.trim(),
      leaderId: leaderId ? Number(leaderId) : null,
      isActive: true,
    });

    res.status(201).json({ success: true, data: team });
  } catch (error) {
    console.error('팀 생성 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 3-3. 팀 수정 (PUT /api/admin/teams/:id)
router.put('/teams/:id', async (req: Request, res: Response) => {
  try {
    const teamId = Number(req.params.id);
    const { name, leaderId, isActive } = req.body;

    const updateData: any = {};
    if (name !== undefined) updateData.name = String(name).trim();
    if (leaderId !== undefined) updateData.leaderId = leaderId ? Number(leaderId) : null;
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);

    const [updated] = await Team.update(updateData, { where: { id: teamId } });
    if (!updated) {
      return res.status(404).json({ success: false, message: '팀을 찾을 수 없습니다.' });
    }

    res.status(200).json({ success: true, message: '팀 정보가 수정되었습니다.' });
  } catch (error) {
    console.error('팀 수정 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 3-4. 구역 목록 조회 (GET /api/admin/groups)
router.get('/groups', async (_req: Request, res: Response) => {
  try {
    const groups = await Group.findAll({
      include: [
        { model: Team, as: 'team', attributes: ['id', 'name'] },
        { model: User, as: 'leader', attributes: ['id', 'name', 'phone', 'role'] },
      ],
      order: [['name', 'ASC']],
    });
    
    res.status(200).json({ success: true, data: groups });
  } catch (error) {
    console.error('구역 목록 조회 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 3-5. 구역 생성 (POST /api/admin/groups)
router.post('/groups', async (req: Request, res: Response) => {
  try {
    const { name, teamId, leaderId } = req.body;
    const normalizedName = String(name || '').replace(/구역$/g, '').trim();

    if (!normalizedName) {
      return res.status(400).json({ success: false, message: '구역명을 입력해 주세요.' });
    }

    const group = await Group.create({
      name: normalizedName,
      teamId: teamId ? Number(teamId) : null,
      leaderId: leaderId ? Number(leaderId) : null,
      isActive: true,
    });
    if (leaderId) {
      await ensureLeaderInMembers(group.getDataValue('id'), Number(leaderId));
    }
    res.status(201).json({ success: true, data: group });
  } catch (error) {
    console.error('구역 생성 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

// 3-6. 구역 수정 - 팀 배정 및 구역장(팀장 겸임 포함) 지정 (PUT /api/admin/groups/:id)
router.put('/groups/:id', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.id);
    const { name, teamId, leaderId, isActive } = req.body;

    const updateData: any = {};
    if (name !== undefined) updateData.name = String(name).replace(/구역$/g, '').trim();
    if (teamId !== undefined) updateData.teamId = teamId ? Number(teamId) : null;
    if (leaderId !== undefined) updateData.leaderId = leaderId ? Number(leaderId) : null;
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);

    const [updated] = await Group.update(updateData, { where: { id: groupId } });
    if (!updated) {
      return res.status(404).json({ success: false, message: '구역을 찾을 수 없습니다.' });
    }
    if (leaderId) {
      await ensureLeaderInMembers(groupId, Number(leaderId));
    }
    res.status(200).json({ success: true, message: '구역 정보가 수정되었습니다.' });
  } catch (error) {
    console.error('구역 수정 오류:', error);
    res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
  }
});

export default router;