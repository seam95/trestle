import React from 'react';
import { usePendingPiQuestions, useRecoveredQuestions, useScopedBlockingForms } from '@/sync/sync-context';
import { respondPiQuestion } from '@/sync/pi-ecosystem-actions';
import { dispatchPageWaiting } from './lib/scroll/timelineScrollIntent';
import { FormCard } from './FormCard';

export const TranscriptForms: React.FC<{ sessionId: string; directory?: string }> = ({ sessionId, directory }) => {
    const forms = useScopedBlockingForms(sessionId, directory);
    const piQuestions = usePendingPiQuestions(sessionId);
    const recovered = useRecoveredQuestions(sessionId, directory);
    return (
        <>
            {forms.map((form) => (
                <WaitingBlock key={form.id} id={form.id}>
                    <FormCard form={form} inChat directory={directory} />
                </WaitingBlock>
            ))}
            {piQuestions.map((question) => (
                <WaitingBlock key={question.form.id} id={question.form.id}>
                    <FormCard
                        form={question.form}
                        inChat
                        directory={directory}
                        onSubmit={(answer) => respondPiQuestion(question, answer)}
                        onCancel={() => respondPiQuestion(question, {})}
                    />
                </WaitingBlock>
            ))}
            {recovered.map((question) => (
                <WaitingBlock key={question.form.id} id={question.form.id}>
                    <FormCard form={question.form} recovered={question} inChat directory={directory} />
                </WaitingBlock>
            ))}
        </>
    );
};

const WaitingBlock: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => {
    const ref = React.useRef<HTMLDivElement | null>(null);
    React.useEffect(() => {
        dispatchPageWaiting(ref.current);
    }, [id]);
    return <div ref={ref} data-waiting-page={id}>{children}</div>;
};
