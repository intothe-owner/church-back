import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database';

export class AttendanceOption extends Model {}

AttendanceOption.init({
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  dayType: {
    type: DataTypes.ENUM('SUN', 'WED'),
    allowNull: false,
    comment: '예배 구분 (SUN: 주일예배, WED: 수요예배)',
  },
  label: {
    type: DataTypes.STRING(50),
    allowNull: false,
    comment: '화면 및 상세 명단 표시명 (예: 19:30, 대면대체예배)',
  },
  shortLabel: {
    type: DataTypes.STRING(30),
    allowNull: false,
    comment: '보고서 상단 요약명 (예: 19시반, 대면대체)',
  },
  sortOrder: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
    comment: '정렬 순서',
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    comment: '사용 여부 (과거 기록 보존을 위해 삭제 대신 비활성화)',
  },
}, {
  sequelize,
  tableName: 'attendance_options',
  comment: '요일별 출석 항목 설정 테이블',
});