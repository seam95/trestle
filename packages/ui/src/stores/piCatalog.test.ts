import { beforeEach, describe, expect, test } from 'bun:test'

import {
  selectAvailableSkillsForDirectory,
  selectCatalogErrorForDirectory,
  setPiCatalog,
  setPiCatalogFailure,
  usePiCatalogStore,
} from '../stores/piCatalog'

const skill = (name: string) => ({
  name,
  description: `${name} description`,
  path: `/repo/${name}/SKILL.md`,
  scope: 'user',
  disableModelInvocation: false,
})

beforeEach(() => {
  usePiCatalogStore.setState({ currentDirectory: null, revision: 0, directories: new Map() })
})

describe('pi catalog store', () => {
  test('keeps the last successful directory and records the failure', () => {
    setPiCatalog('/repo/alpha', [], [skill('review')])
    setPiCatalogFailure('/repo/alpha', 'host offline')

    expect(selectAvailableSkillsForDirectory('/repo/alpha').map((entry) => entry.name)).toEqual(['review'])
    expect(selectCatalogErrorForDirectory('/repo/alpha')).toBe('host offline')

    setPiCatalog('/repo/alpha', [], [skill('review'), skill('deploy')])
    expect(selectCatalogErrorForDirectory('/repo/alpha')).toBeNull()
  })

  test('a failure in one directory does not touch another', () => {
    setPiCatalog('/repo/alpha', [], [skill('alpha-skill')])
    setPiCatalog('/repo/beta', [], [skill('beta-skill')])
    setPiCatalogFailure('/repo/beta', 'offline')

    expect(selectAvailableSkillsForDirectory('/repo/alpha').map((entry) => entry.name)).toEqual(['alpha-skill'])
    expect(selectCatalogErrorForDirectory('/repo/alpha')).toBeNull()
    expect(selectCatalogErrorForDirectory('/repo/beta')).toBe('offline')
  })
})
