import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

export class Team extends Model {}

Team.init({
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING(50),
    allowNull: false,
    unique: true,
    comment: '팀명 (예: 1팀, 2팀)',
  },
  leaderId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: '담당 팀장 ID (users.id)',
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    comment: '팀 활성 여부',
  },
}, {
  sequelize,
  tableName: 'teams',
  comment: '팀 관리 테이블',
});