import { Router, Request, Response } from 'express';
import { Op } from 'sequelize';
import { Group, Member, Team, AttendanceOption, Attendance } from '../models';
import { authenticate, AuthUserPayload } from '../middlewares/authMiddleware';
import { ensureLeaderInMembers } from '../lib/groupHelper';
const router = Router();

// 모든 출석 API는 로그인 필수
router.use(authenticate);

// 요청자가 접근/관리 가능한 구역 확인 헬퍼
const resolveTargetGroup = async (
    user: AuthUserPayload,
    requestedGroupId?: unknown,
    allowTeamReadOnly = false
): Promise<Group | null> => {
    const parsedGroupId = requestedGroupId ? Number(requestedGroupId) : null;

    if (parsedGroupId) {
        const group = await Group.findByPk(parsedGroupId);
        if (!group) return null;

        if (user.role === 'ADMIN') return group;
        if (group.getDataValue('leaderId') === user.id) return group;

        if (allowTeamReadOnly && user.role === 'TEAM_LEADER') {
            const teamId = group.getDataValue('teamId');
            if (teamId) {
                const team = await Team.findOne({ where: { id: teamId, leaderId: user.id } });
                if (team) return group;
            }
        }
        return null;
    }

    return Group.findOne({
        where: { leaderId: user.id, isActive: true },
        order: [['id', 'ASC']],
    });
};

// ==========================================
// 1. 출석 항목 조회 (구역장/팀장/임원 공용)
// GET /api/attendances/options?day_type=SUN|WED
// ==========================================
router.get('/options', async (req: Request, res: Response) => {
    try {
        const dayType = String(req.query.day_type || req.query.dayType || 'SUN').toUpperCase();
        if (!['SUN', 'WED'].includes(dayType)) {
            return res.status(400).json({ success: false, message: 'day_type은 SUN 또는 WED여야 합니다.' });
        }

        const options = await AttendanceOption.findAll({
            where: { dayType, isActive: true },
            order: [['sortOrder', 'ASC'], ['id', 'ASC']],
        });

        res.status(200).json(
            options.map((opt) => ({
                id: opt.getDataValue('id'),
                day_type: opt.getDataValue('dayType'),
                label: opt.getDataValue('label'),
                short_label: opt.getDataValue('shortLabel'),
                sort_order: opt.getDataValue('sortOrder'),
            }))
        );
    } catch (error) {
        console.error('출석 항목 조회 오류:', error);
        res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
    }
});

// ==========================================
// 2. 특정 날짜/요일 구역 출석 조회
// GET /api/attendances?service_date=2026-11-22&day_type=SUN&group_id=1
// ==========================================
router.get('/', async (req: Request, res: Response) => {
    try {
        const user = req.user!;
        const serviceDate = String(req.query.service_date || req.query.serviceDate || '');
        const dayType = String(req.query.day_type || req.query.dayType || 'SUN').toUpperCase();

        if (!serviceDate || !['SUN', 'WED'].includes(dayType)) {
            return res.status(400).json({
                success: false,
                message: 'service_date(YYYY-MM-DD)와 day_type(SUN|WED)을 입력해 주세요.',
            });
        }

        const group = await resolveTargetGroup(user, req.query.group_id || req.query.groupId, true);
        if (!group) {
            return res.status(403).json({ success: false, message: '조회할 수 있는 구역이 없습니다.' });
        }

        const groupId = group.getDataValue('id');
        const groupLeaderId = group.getDataValue('leaderId');
        if (groupLeaderId) {
            await ensureLeaderInMembers(groupId, groupLeaderId);
        }
        const [options, members, records] = await Promise.all([
            AttendanceOption.findAll({
                where: { dayType, isActive: true },
                order: [['sortOrder', 'ASC'], ['id', 'ASC']],
            }),
            Member.findAll({
                where: { groupId, isActive: true },
                order: [['name', 'ASC'], ['id', 'ASC']],
            }),
            Attendance.findAll({
                where: { groupId, serviceDate, dayType },
            }),
        ]);

        const recordMap = new Map<number, Attendance>();
        records.forEach((rec) => {
            recordMap.set(rec.getDataValue('memberId'), rec);
        });

        res.status(200).json({
            success: true,
            group: {
                id: groupId,
                name: group.getDataValue('name'),
            },
            service_date: serviceDate,
            day_type: dayType,
            options: options.map((opt) => ({
                id: opt.getDataValue('id'),
                label: opt.getDataValue('label'),
                short_label: opt.getDataValue('shortLabel'),
                sort_order: opt.getDataValue('sortOrder'),
            })),
            members: members.map((m) => {
                const memberId = m.getDataValue('id');
                const rec = recordMap.get(memberId);
                return {
                    id: memberId,
                    name: m.getDataValue('name'),
                    phone: m.getDataValue('phone'),
                    option_id: rec ? rec.getDataValue('optionId') : null,
                    memo: rec ? rec.getDataValue('memo') || '' : '',
                };
            }),
        });
    } catch (error) {
        console.error('출석 조회 오류:', error);
        res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
    }
});

// ==========================================
// 3. 구역 출석 일괄 저장 (등록 + 수정 동시 처리)
// POST /api/attendances/bulk
// ==========================================
router.post('/bulk', async (req: Request, res: Response) => {
    try {
        const user = req.user!;
        const { group_id, groupId, service_date, serviceDate, day_type, dayType, records } = req.body;

        const finalServiceDate = String(service_date || serviceDate || '');
        const finalDayType = String(day_type || dayType || '').toUpperCase();

        if (!finalServiceDate || !['SUN', 'WED'].includes(finalDayType) || !Array.isArray(records)) {
            return res.status(400).json({
                success: false,
                message: 'service_date, day_type, records 배열을 확인해 주세요.',
            });
        }

        const group = await resolveTargetGroup(user, group_id || groupId, false);
        if (!group) {
            return res.status(403).json({
                success: false,
                message: '출석을 저장할 담당 구역 권한이 없습니다.',
            });
        }

        const targetGroupId = group.getDataValue('id');

        const payload = records
            .filter((item: any) => item.member_id || item.memberId)
            .filter((item: any) => item.option_id || item.optionId)
            .map((item: any) => ({
                groupId: targetGroupId,
                memberId: Number(item.member_id ?? item.memberId),
                serviceDate: finalServiceDate,
                dayType: finalDayType,
                optionId: Number(item.option_id ?? item.optionId),
                memo: item.memo ? String(item.memo).trim() : null,
            }));

        if (payload.length === 0) {
            return res.status(400).json({ success: false, message: '저장할 출석 항목을 선택해 주세요.' });
        }

        await Attendance.bulkCreate(payload, {
            updateOnDuplicate: ['optionId', 'memo', 'updatedAt'],
        });

        res.status(200).json({
            success: true,
            message: '출석이 저장되었습니다.',
            savedCount: payload.length,
        });
    } catch (error) {
        console.error('출석 일괄 저장 오류:', error);
        res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
    }
});

// ==========================================
// 4. 팀장 / 임원용 전체·팀별 출석 현황 요약
// GET /api/attendances/summary?service_date=2026-11-22&day_type=SUN
// ==========================================
router.get('/summary', async (req: Request, res: Response) => {
    try {
        const user = req.user!;
        const serviceDate = String(req.query.service_date || req.query.serviceDate || '');
        const dayType = String(req.query.day_type || req.query.dayType || 'SUN').toUpperCase();

        if (!serviceDate || !['SUN', 'WED'].includes(dayType)) {
            return res.status(400).json({
                success: false,
                message: 'service_date(YYYY-MM-DD)와 day_type(SUN|WED)을 입력해 주세요.',
            });
        }

        if (user.role === 'GROUP_LEADER') {
            return res.status(403).json({ success: false, message: '팀장 또는 임원만 조회할 수 있습니다.' });
        }

        // 권한에 따라 조회할 구역 범위 결정
        const groupWhere: any = { isActive: true };
        if (user.role === 'TEAM_LEADER') {
            const myTeams = await Team.findAll({ where: { leaderId: user.id, isActive: true } });
            const teamIds = myTeams.map((t) => t.getDataValue('id'));
            groupWhere[Op.or] = [
                { teamId: { [Op.in]: teamIds } },
                { leaderId: user.id }, // 겸임 구역 포함
            ];
        }

        const [options, groups] = await Promise.all([
            AttendanceOption.findAll({
                where: { dayType, isActive: true },
                order: [['sortOrder', 'ASC'], ['id', 'ASC']],
            }),
            Group.findAll({
                where: groupWhere,
                include: [
                    { model: Team, as: 'team', attributes: ['id', 'name'] },
                    { model: Member, as: 'members', where: { isActive: true }, required: false, attributes: ['id', 'name'] },
                ],
                order: [['name', 'ASC']],
            }),
        ]);

        const groupIds = groups.map((g) => g.getDataValue('id'));
        const attendances = await Attendance.findAll({
            where: {
                groupId: { [Op.in]: groupIds },
                serviceDate,
                dayType,
            },
        });

        const summary = groups.map((g) => {
            const gId = g.getDataValue('id');
            const members = (g.getDataValue('members') as Member[]) || [];
            const groupAttendances = attendances.filter((a) => a.getDataValue('groupId') === gId);

            const countsByOption: Record<number, number> = {};
            options.forEach((opt) => {
                const optId = opt.getDataValue('id');
                countsByOption[optId] = groupAttendances.filter((a) => a.getDataValue('optionId') === optId).length;
            });

            return {
                group_id: gId,
                group_name: g.getDataValue('name'),
                team_name: g.getDataValue('team')?.getDataValue('name') || null,
                total_members: members.length,
                checked_count: groupAttendances.length,
                is_submitted: groupAttendances.length > 0,
                counts_by_option: countsByOption,
            };
        });

        res.status(200).json({
            success: true,
            service_date: serviceDate,
            day_type: dayType,
            options: options.map((opt) => ({
                id: opt.getDataValue('id'),
                label: opt.getDataValue('label'),
                short_label: opt.getDataValue('shortLabel'),
            })),
            groups: summary,
        });
    } catch (error) {
        console.error('출석 현황 요약 조회 오류:', error);
        res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
    }
});

export default router;