import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

export class Attendance extends Model {}

Attendance.init({
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  groupId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    comment: '구역 ID (groups.id)',
  },
  memberId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    comment: '구역원 ID (members.id)',
  },
  serviceDate: {
    type: DataTypes.DATEONLY,
    allowNull: false,
    comment: '예배 날짜 (YYYY-MM-DD)',
  },
  dayType: {
    type: DataTypes.ENUM('SUN', 'WED'),
    allowNull: false,
    comment: '예배 구분 (SUN: 주일예배, WED: 수요예배)',
  },
  optionId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    comment: '선택한 출석 항목 ID (attendance_options.id)',
  },
  memo: {
    type: DataTypes.STRING(255),
    allowNull: true,
    comment: '사유 메모 (예: 타지 직장, 믿음연약)',
  },
}, {
  sequelize,
  tableName: 'attendances',
  comment: '예배 출석 체크 기록 테이블',
  indexes: [
    {
      unique: true,
      name: 'uq_member_service_day',
      fields: ['memberId', 'serviceDate', 'dayType'],
    },
  ],
});