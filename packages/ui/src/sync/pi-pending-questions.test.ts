import { afterEach, describe, expect, test } from 'bun:test'
import type { SessionStateRecord } from '@pialo/contracts'

import { resetGlobalBlockingRequests, useGlobalBlockingRequestsStore } from './global-blocking-requests'
import {
  applyPiPendingQuestionSnapshot,
  applyPiPendingQuestionState,
  rememberPiQuestionTitle,
  resetPiPendingQuestionsState,
} from './pi-pending-questions'

const record = (sessionId: string, toolCallId: string | null, directory = '/repo'): SessionStateRecord => ({
  sessionId,
  directory,
  lastActivityAt: 1,
  state: {
    execution: 'running',
    runId: 'run-1',
    needsInput: toolCallId === null
      ? null
      : { interactionId: `tool:${toolCallId}`, kind: 'tool-response', toolCallId },
    completion: null,
    completionUnread: false,
    queuedCount: 0,
    backgroundWork: false,
  },
})

const questionsOf = (sessionId: string) => (
  useGlobalBlockingRequestsStore.getState().bySession.get(sessionId)?.questions ?? []
)

afterEach(() => {
  resetPiPendingQuestionsState()
  resetGlobalBlockingRequests()
})

describe('Pi pending questions', () => {
  test('a state push adds the waiting question and clears it when the response settles', () => {
    applyPiPendingQuestionState(record('ses_a', 'call-1'))
    expect(questionsOf('ses_a')).toEqual([{ id: 'call-1', sessionID: 'ses_a', title: '' }])

    applyPiPendingQuestionState(record('ses_a', null))
    expect(questionsOf('ses_a')).toEqual([])
    expect(useGlobalBlockingRequestsStore.getState().bySession.has('ses_a')).toBe(false)
  })

  test('a title that arrives after the state push fills the question without another entry', () => {
    applyPiPendingQuestionState(record('ses_a', 'call-1'))
    rememberPiQuestionTitle('ses_a', 'call-1', 'Delete the file?')

    expect(questionsOf('ses_a')).toEqual([{ id: 'call-1', sessionID: 'ses_a', title: 'Delete the file?' }])
  })

  test('a title that arrives before the state push is used when the question appears', () => {
    rememberPiQuestionTitle('ses_a', 'call-1', 'Delete the file?')
    applyPiPendingQuestionState(record('ses_a', 'call-1'))

    expect(questionsOf('ses_a')).toEqual([{ id: 'call-1', sessionID: 'ses_a', title: 'Delete the file?' }])
  })

  test('a state push that clears the question returns what it removed', () => {
    applyPiPendingQuestionState(record('ses_a', 'call-1'))

    expect(applyPiPendingQuestionState(record('ses_a', null))).toEqual([
      { id: 'call-1', sessionID: 'ses_a', title: '' },
    ])
  })

  test('a snapshot reports the questions it replaced so the form can close with the badge', () => {
    applyPiPendingQuestionState(record('ses_a', 'call-1'))

    const removed = applyPiPendingQuestionSnapshot([record('ses_a', 'call-2')])

    expect(removed.map(({ sessionId, question }) => [sessionId, question.id])).toEqual([
      ['ses_a', 'call-1'],
    ])
  })

  test('a snapshot replaces questions, and a live session keeps the value it pushed meanwhile', () => {
    applyPiPendingQuestionState(record('ses_live', 'call-live'))
    applyPiPendingQuestionState(record('ses_gone', 'call-gone'))

    applyPiPendingQuestionSnapshot(
      [record('ses_snapshot', 'call-snapshot'), record('ses_cleared', null)],
      new Set(['ses_live']),
    )

    expect(questionsOf('ses_live')).toEqual([{ id: 'call-live', sessionID: 'ses_live', title: '' }])
    expect(questionsOf('ses_snapshot')).toEqual([{ id: 'call-snapshot', sessionID: 'ses_snapshot', title: '' }])
    expect(questionsOf('ses_gone')).toEqual([])
    expect(questionsOf('ses_cleared')).toEqual([])
  })
})
