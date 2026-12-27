import {
  BooleanColumn,
  Column,
  CreateDateColumn,
  DateTimeColumn,
  Index,
  TaonBaseAbstractEntity,
  TaonEntity,
} from 'taon/src';

import { TaonSessionIdentityProvider } from '../taon-session-user/taon-session-user.models';

export type TaonSessionAuthTransactionStatus =
  | 'PENDING'
  | 'CLAIMED'
  | 'READY'
  | 'CONSUMED';

@TaonEntity({
  className: 'TaonSessionAuthTransactionEntity',
  createTable: true,
})
//#region @websql
@Index(['stateHash'], { unique: true })
@Index(['nonceHash'], { unique: true })
@Index(['handoffHash'], { unique: true })
@Index(['expiresAt'])
@Index(['callerHash', 'createdAt'])
//#endregion
export class TaonSessionAuthTransactionEntity extends TaonBaseAbstractEntity<TaonSessionAuthTransactionEntity> {
  //#region @websql
  @Column({ type: 'varchar', length: 20 })
  //#endregion
  provider!: TaonSessionIdentityProvider;

  //#region @websql
  @Column({ type: 'varchar', length: 64 })
  //#endregion
  stateHash!: string;

  //#region @websql
  @Column({ type: 'varchar', length: 64 })
  //#endregion
  nonceHash!: string;

  //#region @websql
  @Column({ type: 'varchar', length: 20 })
  //#endregion
  platform!: 'web' | 'android' | 'ios';

  //#region @websql
  @Column({ type: 'varchar', length: 20 })
  //#endregion
  operation!: 'login' | 'connect';

  //#region @websql
  @Column({ type: 'varchar', length: 500 })
  //#endregion
  clientId!: string;

  //#region @websql
  @Column({ nullable: true, type: 'varchar', length: 2048 })
  //#endregion
  redirectUri?: string;

  //#region @websql
  @Column({ type: 'varchar', length: 100 })
  //#endregion
  contextName!: string;

  //#region @websql
  @Column({ nullable: true, type: 'int' })
  //#endregion
  userId?: number;

  //#region @websql
  @Column({ nullable: true, type: 'int' })
  //#endregion
  sessionId?: number;

  //#region @websql
  @Column({ nullable: true, type: 'varchar', length: 64 })
  //#endregion
  callerHash?: string;

  //#region @websql
  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  //#endregion
  status!: TaonSessionAuthTransactionStatus;

  //#region @websql
  @Column({ nullable: true, type: 'varchar', length: 64 })
  //#endregion
  handoffHash?: string;

  //#region @websql
  @Column({ nullable: true, type: 'varchar', length: 500 })
  //#endregion
  subject?: string;

  //#region @websql
  @Column({ nullable: true, type: 'varchar', length: 500 })
  //#endregion
  email?: string;

  //#region @websql
  @BooleanColumn(false)
  //#endregion
  emailVerified!: boolean;

  //#region @websql
  @BooleanColumn(false)
  //#endregion
  privateEmail!: boolean;

  //#region @websql
  @Column({ type: 'datetime' })
  //#endregion
  expiresAt!: Date;

  //#region @websql
  @DateTimeColumn()
  //#endregion
  claimedAt?: Date;

  //#region @websql
  @CreateDateColumn()
  //#endregion
  createdAt!: Date;
}
