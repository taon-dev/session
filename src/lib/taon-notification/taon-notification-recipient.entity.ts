//#region imports
import {
  Column,
  DateTimeColumn,
  ManyToOne,
  StringColumn,
  Taon,
  TaonBaseAbstractEntity,
  TaonEntity,
} from 'taon/src';
import { _ } from 'tnp-core/src';

import { TaonNotificationEntity } from '../taon-notification/taon-notification.entity';
import { TaonSessionUserEntity } from '../taon-session-user/taon-session-user.entity';

//#endregion

@TaonEntity({
  className: 'TaonNotificationRecipientEntity',
  createTable: true,
})
export class TaonNotificationRecipientEntity extends TaonBaseAbstractEntity<TaonNotificationRecipientEntity> {
  //#region @websql
  @Column({
    type: 'int',
  })
  //#endregion
  notificationId!: number;

  //#region @websql
  @Column({ type: 'int' })
  //#endregion
  userId!: number;

  //#region @websql
  @ManyToOne(
    () => TaonNotificationEntity,
    notification => notification.recipients,
    {
      onDelete: 'CASCADE',
    },
  )
  //#endregion
  notification!: TaonNotificationEntity;

  //#region @websql
  @ManyToOne(() => TaonSessionUserEntity, {
    onDelete: 'CASCADE',
  })
  //#endregion
  user!: TaonSessionUserEntity;

  //#region @websql
  @Column({ type: 'datetime', nullable: true })
  //#endregion
  readAt?: Date;

  //#region @websql
  @Column({ type: 'datetime', nullable: true })
  //#endregion
  dismissedAt?: Date;

  //#region @websql
  @Column({ type: 'datetime', nullable: true })
  //#endregion
  deliveredAt?: Date;
}
