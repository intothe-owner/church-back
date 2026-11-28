import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

export class User extends Model {}

User.init({
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING(50),
    allowNull: false,
    comment: '사용자 이름',
  },
  phone: {
    type: DataTypes.STRING(20),
    allowNull: false,
    unique: true,
    comment: '연락처 (하이픈 제외 숫자만, 로그인 ID)',
  },
  password: {
    type: DataTypes.STRING(255),
    allowNull: false,
    comment: '암호화된 비밀번호',
  },
  role: {
    type: DataTypes.ENUM('ADMIN', 'TEAM_LEADER', 'GROUP_LEADER'),
    allowNull: false,
    defaultValue: 'GROUP_LEADER',
    comment: '직분 (ADMIN: 임원, TEAM_LEADER: 팀장, GROUP_LEADER: 구역장)',
  },
  requestedGroupName: {
    type: DataTypes.STRING(50),
    allowNull: true,
    comment: '회원가입 시 신청한 구역명 (예: 211, 222)',
  },
  isApproved: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    comment: '임원 승인 여부 (true일 때만 로그인 가능)',
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    comment: '계정 활성 여부',
  },
}, {
  sequelize,
  tableName: 'users',
  comment: '임원/팀장/구역장 회원 테이블',
});