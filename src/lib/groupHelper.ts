import { Transaction } from 'sequelize';
import { User, Member } from '../models';

/**
 * 구역장(leaderId)이 해당 구역(groupId)의 구역원(members)에 없으면 자동 등록
 */
export const ensureLeaderInMembers = async (
  groupId: number,
  leaderId: number,
  transaction?: Transaction
): Promise<void> => {
  const leader = await User.findByPk(leaderId, { transaction });
  if (!leader) return;

  const name = String(leader.getDataValue('name') || '').trim();
  const phone = String(leader.getDataValue('phone') || '').trim();
  if (!name || !phone) return;

  const existingMember = await Member.findOne({
    where: { groupId, phone },
    transaction,
  });

  if (!existingMember) {
    await Member.create(
      {
        groupId,
        name,
        phone,
        isActive: true,
      },
      { transaction }
    );
  } else if (!existingMember.getDataValue('isActive')) {
    await existingMember.update({ name, isActive: true }, { transaction });
  }
};