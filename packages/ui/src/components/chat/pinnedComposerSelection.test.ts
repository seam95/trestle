import { describe, expect, test } from 'bun:test';
import { resolvePinnedComposerSelection } from './pinnedComposerSelection';

const record = {
    model: { providerID: 'anthropic', id: 'claude', variant: 'high' },
};

describe('pinned composer selection', () => {
    test('follows the session record when nothing was picked in the composer', () => {
        expect(resolvePinnedComposerSelection({ savedModel: null, savedVariant: undefined, record })).toEqual({
            model: { providerId: 'anthropic', modelId: 'claude' },
            variant: 'high',
        });
    });

    test('a pick saved for the session wins over the record', () => {
        expect(resolvePinnedComposerSelection({
            savedModel: { providerId: 'openai', modelId: 'gpt' },
            savedVariant: 'low',
            record,
        })).toEqual({
            model: { providerId: 'openai', modelId: 'gpt' },
            variant: 'low',
        });
    });

    test('an effort saved as Default stays Default instead of the record\'s', () => {
        expect(resolvePinnedComposerSelection({ savedModel: null, savedVariant: null, record }).variant).toBeNull();
    });

    test('a different model does not inherit the record’s effort', () => {
        expect(resolvePinnedComposerSelection({
            savedModel: { providerId: 'openai', modelId: 'gpt' }, savedVariant: undefined, record,
        }).variant).toBeUndefined();
    });

    test('the record\'s "default" effort is no effort, as the main chat shows it', () => {
        const unset = { ...record, model: { ...record.model, variant: 'default' } };
        expect(resolvePinnedComposerSelection({ savedModel: null, savedVariant: undefined, record: unset }).variant).toBeUndefined();
    });

    test('an effort saved as "default" is an explicit Default that still wins over the record', () => {
        expect(resolvePinnedComposerSelection({ savedModel: null, savedVariant: 'default', record }).variant).toBeNull();
        expect(resolvePinnedComposerSelection({ savedModel: null, savedVariant: ' default ', record }).variant).toBeNull();
    });

    test('a real effort saved for the session wins over the record\'s', () => {
        expect(resolvePinnedComposerSelection({ savedModel: null, savedVariant: 'low', record }).variant).toBe('low');
    });

    test('a session without a record or picks has no model of its own', () => {
        expect(resolvePinnedComposerSelection({ savedModel: null, savedVariant: undefined, record: undefined })).toEqual({
            model: null,
            variant: undefined,
        });
    });
});
