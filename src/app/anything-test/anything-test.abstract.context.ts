//#region imports
import { createContext, TaonBaseContext } from 'taon/src';

import { AnythingTestController } from './anything-test.controller';
import { AnythingTestEntity } from './anything-test.entity';
import { AnythingTestRepository } from './anything-test.repository';
//#endregion

export const AnythingTestContext = createContext(() => ({
  contextName: 'AnythingTestContext',
  abstract: true,
  contexts: { TaonBaseContext },
  entities: { AnythingTestEntity: AnythingTestEntity },
  controllers: { AnythingTestController },
  repositories: { AnythingTestRepository },
}));
