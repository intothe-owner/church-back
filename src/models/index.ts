import { User } from './User';
import { Team } from './Team';
import { Group } from './Group';
import { Member } from './Member';
import { AttendanceOption } from './AttendanceOption';
import { Attendance } from './Attendance';

// --- 테이블 간의 관계(Relation) 정의 ---

// 1. 회원(팀장) - 팀 (1:N)
User.hasMany(Team, { foreignKey: 'leaderId', as: 'leadingTeams', onDelete: 'SET NULL' });
Team.belongsTo(User, { foreignKey: 'leaderId', as: 'leader' });

// 2. 팀 - 구역 (1:N)
Team.hasMany(Group, { foreignKey: 'teamId', as: 'groups', onDelete: 'SET NULL' });
Group.belongsTo(Team, { foreignKey: 'teamId', as: 'team' });

// 3. 회원(구역장/겸임팀장) - 구역 (1:N)
User.hasMany(Group, { foreignKey: 'leaderId', as: 'leadingGroups', onDelete: 'SET NULL' });
Group.belongsTo(User, { foreignKey: 'leaderId', as: 'leader' });

// 4. 구역 - 구역원 (1:N)
Group.hasMany(Member, { foreignKey: 'groupId', as: 'members', onDelete: 'CASCADE' });
Member.belongsTo(Group, { foreignKey: 'groupId', as: 'group' });

// 5. 구역 - 출석기록 (1:N)
Group.hasMany(Attendance, { foreignKey: 'groupId', as: 'attendances', onDelete: 'CASCADE' });
Attendance.belongsTo(Group, { foreignKey: 'groupId', as: 'group' });

// 6. 구역원 - 출석기록 (1:N)
Member.hasMany(Attendance, { foreignKey: 'memberId', as: 'attendances', onDelete: 'CASCADE' });
Attendance.belongsTo(Member, { foreignKey: 'memberId', as: 'member' });

// 7. 출석항목 - 출석기록 (1:N)
AttendanceOption.hasMany(Attendance, { foreignKey: 'optionId', as: 'attendances', onDelete: 'RESTRICT' });
Attendance.belongsTo(AttendanceOption, { foreignKey: 'optionId', as: 'option' });

export {
  User,
  Team,
  Group,
  Member,
  AttendanceOption,
  Attendance,
};