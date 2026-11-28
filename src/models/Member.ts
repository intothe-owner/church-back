import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

export class Member extends Model {}

Member.init({
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  groupId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    comment: '소속 구역 ID (groups.id)',
  },
  name: {
    type: DataTypes.STRING(50),
    allowNull: false,
    comment: '구역원 이름',
  },
  phone: {
    type: DataTypes.STRING(20),
    allowNull: false,
    comment: '구역원 연락처 (하이픈 제외 숫자만)',
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    comment: '재적 여부 (false 시 소프트 삭제 처리)',
  },
}, {
  sequelize,
  tableName: 'members',
  comment: '구역원 관리 테이블',
});