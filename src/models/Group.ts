import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

export class Group extends Model {}

Group.init({
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  teamId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: '소속 팀 ID (teams.id)',
  },
  name: {
    type: DataTypes.STRING(50),
    allowNull: false,
    unique: true,
    comment: '구역명 (예: 211, 214, 222)',
  },
  leaderId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: '담당 구역장 ID (users.id - 팀장 ID가 들어가면 겸임 처리)',
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    comment: '구역 활성 여부',
  },
}, {
  sequelize,
  tableName: 'groups',
  comment: '구역 관리 테이블',
});