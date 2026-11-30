import { CoreError, toCoreError, type TransferEvent, type TransferState } from '@pocketly/core-contract';
import fixture from '@pocketly/core-contract/fixtures/state-machine.json';
import { InvalidTransitionError, nextTransferState, transition } from '../src/domain/transferStateMachine';

const allowed = new Map(fixture.transitions.map((t) => [`${t.from}:${t.event}`, t.to]));

describe('transfer state machine (NFR-TEST-03)', () => {
  // Exhaustive: every state × every event.
  for (const from of fixture.states as TransferState[]) {
    for (const event of fixture.events as TransferEvent[]) {
      const expected = allowed.get(`${from}:${event}`);
      it(`${from} --${event}--> ${expected ?? 'invalid'}`, () => {
        expect(nextTransferState(from, event)).toBe(expected);
        if (expected === undefined) {
          expect(() => transition(from, event)).toThrow(InvalidTransitionError);
          // NFR-MONEY-04: a typed error in every build, which the app shows as "Something went wrong".
          const error = (() => {
            try {
              transition(from, event);
            } catch (e) {
              return e;
            }
          })();
          expect(error).toBeInstanceOf(CoreError);
          expect((error as CoreError).code).toBe('SERVER_ERROR');
          // As kmpCore's error arrives over the bridge: a plain Error carrying "[CODE] message".
          expect(toCoreError(new Error((error as Error).message)).code).toBe('SERVER_ERROR');
        } else {
          expect(transition(from, event)).toBe(expected);
        }
      });
    }
  }
});
