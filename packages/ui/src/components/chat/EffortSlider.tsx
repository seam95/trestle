import React from 'react';
import { formatEffortLabel } from './mobileControlsUtils';

type EffortSliderProps = {
    levels: readonly string[];
    value: string | null | undefined;
    onSelect: (level: string | undefined) => void;
    labels: { title: string; default: string };
};

const SLIDER_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End']);

const STAR_SPOTS = [
    { insetInlineStart: '6%', insetBlockStart: '38%' },
    { insetInlineStart: '20%', insetBlockStart: '68%' },
    { insetInlineStart: '34%', insetBlockStart: '30%' },
    { insetInlineStart: '47%', insetBlockStart: '70%' },
    { insetInlineStart: '60%', insetBlockStart: '42%' },
    { insetInlineStart: '74%', insetBlockStart: '64%' },
    { insetInlineStart: '88%', insetBlockStart: '34%' },
] as const;

const keepSliderKeysOnTheThumb = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (SLIDER_KEYS.has(event.key)) event.stopPropagation();
};

const sliderIndex = (levels: readonly string[], value: string | null | undefined) => {
    const index = levels.indexOf(value ?? '');
    return index < 0 ? 0 : index + 1;
};

const writeFill = (field: HTMLElement, ratio: number) => {
    field.style.setProperty('--effort-ratio', ratio.toFixed(4));
};

export function EffortSlider({ levels, value, onSelect, labels }: EffortSliderProps) {
    const fieldRef = React.useRef<HTMLDivElement>(null);
    const draggingRef = React.useRef(false);
    const [draft, setDraft] = React.useState<number | null>(null);
    const max = levels.length;
    const index = sliderIndex(levels, value);
    const shown = draft ?? index;
    const currentLabel = draft === null
        ? (value ? formatEffortLabel(value) : labels.default)
        : (Math.round(draft) === 0 ? labels.default : formatEffortLabel(levels[Math.round(draft) - 1]));
    const energy = max === 0 ? 0 : shown / max;
    const isMax = shown === max && shown > 0;
    const valueTone = shown === 0 ? 'default' : energy < 0.5 ? 'ink' : 'hot';

    React.useLayoutEffect(() => {
        if (fieldRef.current) writeFill(fieldRef.current, energy);
    }, [energy]);

    const beginDrag = () => {
        draggingRef.current = true;
        setDraft(index);
    };

    const endDrag = () => {
        draggingRef.current = false;
        if (draft === null) return;
        const next = Math.round(draft);
        setDraft(null);
        if (next !== index) onSelect(next === 0 ? undefined : levels[next - 1]);
    };

    const commit = (raw: number) => {
        const next = Math.round(raw);
        if (next !== index) onSelect(next === 0 ? undefined : levels[next - 1]);
    };

    return (
        <div className="flex flex-col gap-y-0.5">
            <div className="flex h-5 items-center justify-between gap-x-3 typography-micro">
                <span className="text-muted-foreground">{labels.title}</span>
                <span
                    data-tone={valueTone}
                    className="effort-slider__value font-medium lowercase"
                    style={{ '--effort-strength': energy } as React.CSSProperties}
                >{currentLabel}</span>
            </div>
            <div
                ref={fieldRef}
                data-dragging={draft === null ? undefined : 'true'}
                className="effort-slider-field relative flex h-7 items-center [@media(pointer:coarse)]:h-9"
            >
                <span aria-hidden="true" data-max={isMax ? 'true' : undefined} className="effort-slider__rail">
                    <span className="effort-slider__energy">
                        {STAR_SPOTS.map((spot) => (
                            <span key={spot.insetInlineStart} className="effort-slider__star" style={spot} />
                        ))}
                    </span>
                    <span className="effort-slider__ticks">
                        {levels.slice(0, -1).map((level, tick) => (
                            tick + 1 === index ? null : (
                                <span
                                    key={level}
                                    data-reached={tick + 1 < index ? 'true' : undefined}
                                    className="effort-slider__tick"
                                    style={{ insetInlineStart: `${((tick + 1) / max) * 100}%` }}
                                />
                            )
                        ))}
                    </span>
                </span>
                <input
                    type="range"
                    min={0}
                    max={max}
                    step={max === 0 ? 1 : 1 / max}
                    value={shown}
                    aria-label={labels.title}
                    aria-valuetext={currentLabel}
                    onInput={(event) => {
                        const field = event.currentTarget.closest<HTMLElement>('.effort-slider-field');
                        if (field) writeFill(field, Number(event.currentTarget.value) / max);
                    }}
                    onChange={(event) => {
                        const raw = Number(event.currentTarget.value);
                        if (draggingRef.current) setDraft(raw);
                        else commit(raw);
                    }}
                    onKeyDown={keepSliderKeysOnTheThumb}
                    onPointerDown={beginDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={endDrag}
                    className="effort-slider"
                />
            </div>
            <div className="flex items-center justify-between typography-micro text-muted-foreground">
                <span>{labels.default}</span>
                <span className="lowercase">{formatEffortLabel(levels.at(-1))}</span>
            </div>
        </div>
    );
}
