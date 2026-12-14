import { Column, Index, TaonBaseAbstractEntity, TaonEntity } from 'taon/src';

@TaonEntity({
  className: 'TaonSessionAppleStateEntity',
  createTable: true,
})
export class TaonSessionAppleStateEntity extends TaonBaseAbstractEntity<TaonSessionAppleStateEntity> {
  //#region @websql
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 72 })
  //#endregion
  state!: string;

  //#region @websql
  @Column({ type: 'varchar', length: 72 })
  //#endregion
  nonce!: string;

  //#region @websql
  @Column({ type: 'varchar', length: 64 })
  //#endregion
  bindingHash!: string;

  //#region @websql
  @Column({ type: 'int' })
  //#endregion
  expiresAt!: number;
}
