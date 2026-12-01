import React from 'react';
import { nestedScrollableConsumesWheelUp, onNestedRowExpand } from '@/components/chat/lib/scroll/timelineScrollIntent';

const BOTTOM_THRESHOLD_PX = 8;

export interface UseActivityScrollBoxOptions {
    autoFollow: boolean;
    stepCount: number;
}

export function useActivityScrollBox({
    autoFollow,
    stepCount,
}: UseActivityScrollBoxOptions) {
    const scrollRef = React.useRef<HTMLElement | null>(null);
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const isFollowingRef = React.useRef(autoFollow);
    const smoothScrollingRef = React.useRef(false);
    const lastScrollTopRef = React.useRef(0);
    const touchStartYRef = React.useRef<number | null>(null);
    const stepCountRef = React.useRef(stepCount);
    stepCountRef.current = stepCount;
    const seenStepCountRef = React.useRef(stepCount);
    const [isNearBottom, setIsNearBottom] = React.useState(true);
    const [unreadCount, setUnreadCount] = React.useState(0);

    const syncMetrics = React.useCallback((element: HTMLElement) => {
        const overflow = element.scrollHeight > element.clientHeight + 1;
        const nearBottom = !overflow || element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_THRESHOLD_PX;
        if (autoFollow && !overflow) {
            isFollowingRef.current = true;
            smoothScrollingRef.current = false;
            seenStepCountRef.current = stepCountRef.current;
            setUnreadCount(0);
        }
        setIsNearBottom(nearBottom);
        return nearBottom;
    }, [autoFollow]);

    const pinToBottom = React.useCallback((element: HTMLElement) => {
        smoothScrollingRef.current = false;
        const maxTop = Math.max(0, element.scrollHeight - element.clientHeight);
        element.scrollTop = maxTop;
        lastScrollTopRef.current = element.scrollTop;
        seenStepCountRef.current = stepCountRef.current;
        setUnreadCount(0);
        syncMetrics(element);
    }, [syncMetrics]);

    React.useLayoutEffect(() => {
        const element = scrollRef.current;
        if (!element) return;
        if (autoFollow && isFollowingRef.current) {
            pinToBottom(element);
        } else {
            syncMetrics(element);
        }
    }, [autoFollow, pinToBottom, syncMetrics]);

    React.useEffect(() => {
        if (!autoFollow) return;
        if (isFollowingRef.current) {
            seenStepCountRef.current = stepCount;
            setUnreadCount(0);
            const element = scrollRef.current;
            if (element && !smoothScrollingRef.current) pinToBottom(element);
            return;
        }
        setUnreadCount(Math.max(0, stepCount - seenStepCountRef.current));
    }, [autoFollow, pinToBottom, stepCount]);

    React.useEffect(() => {
        const content = contentRef.current;
        const scroller = scrollRef.current;
        if (!content || !scroller || !globalThis.ResizeObserver) return;
        const observer = new ResizeObserver(() => {
            if (autoFollow && isFollowingRef.current) {
                if (smoothScrollingRef.current && scroller.scrollTo) {
                    scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
                    syncMetrics(scroller);
                } else {
                    pinToBottom(scroller);
                }
            } else {
                syncMetrics(scroller);
            }
        });
        observer.observe(content);
        observer.observe(scroller);
        return () => observer.disconnect();
    }, [autoFollow, pinToBottom, syncMetrics]);

    React.useEffect(() => {
        const element = scrollRef.current;
        if (!element) return;
        const handleScrollEnd = () => {
            smoothScrollingRef.current = false;
        };
        element.addEventListener('scrollend', handleScrollEnd);
        return () => element.removeEventListener('scrollend', handleScrollEnd);
    }, []);

    React.useEffect(() => {
        const element = scrollRef.current;
        if (!element) return;
        return onNestedRowExpand(element, (event) => {
            if (autoFollow) {
                isFollowingRef.current = false;
                smoothScrollingRef.current = false;
                seenStepCountRef.current = stepCountRef.current;
            }
            if (element.scrollHeight > element.clientHeight + 1) {
                event.stopPropagation();
            }
        });
    }, [autoFollow]);

    const onWheel = React.useCallback((event: React.WheelEvent<HTMLElement>) => {
        if (!autoFollow) return;
        const element = scrollRef.current;
        if (event.deltaY < 0 && element && element.scrollTop > 0 && !nestedScrollableConsumesWheelUp(element, event.target)) {
            smoothScrollingRef.current = false;
            if (isFollowingRef.current) {
                isFollowingRef.current = false;
                seenStepCountRef.current = stepCountRef.current;
            }
        }
    }, [autoFollow]);

    const onTouchStart = React.useCallback((event: React.TouchEvent<HTMLElement>) => {
        touchStartYRef.current = event.touches[0]?.clientY ?? null;
    }, []);

    const onTouchMove = React.useCallback((event: React.TouchEvent<HTMLElement>) => {
        if (!autoFollow) return;
        const element = scrollRef.current;
        const startY = touchStartYRef.current;
        const touch = event.touches[0];
        if (!element || element.scrollTop <= 0 || startY === null || !touch) return;
        if (touch.clientY > startY + 4 && !nestedScrollableConsumesWheelUp(element, event.target) && isFollowingRef.current) {
            isFollowingRef.current = false;
            smoothScrollingRef.current = false;
            seenStepCountRef.current = stepCountRef.current;
        }
    }, [autoFollow]);

    const onTouchEnd = React.useCallback(() => {
        touchStartYRef.current = null;
    }, []);

    const onTouchCancel = React.useCallback(() => {
        touchStartYRef.current = null;
    }, []);

    const onScroll = React.useCallback((event: React.UIEvent<HTMLElement>) => {
        const element = event.currentTarget;
        const nearBottom = syncMetrics(element);
        if (autoFollow) {
            if (nearBottom) {
                isFollowingRef.current = true;
                smoothScrollingRef.current = false;
                seenStepCountRef.current = stepCountRef.current;
                setUnreadCount(0);
            } else if (element.scrollTop < lastScrollTopRef.current - 1) {
                smoothScrollingRef.current = false;
                if (isFollowingRef.current) {
                    isFollowingRef.current = false;
                    seenStepCountRef.current = stepCountRef.current;
                }
            }
        }
        lastScrollTopRef.current = element.scrollTop;
    }, [autoFollow, syncMetrics]);

    const scrollToBottom = React.useCallback(() => {
        const element = scrollRef.current;
        if (!element) return;
        isFollowingRef.current = true;
        seenStepCountRef.current = stepCountRef.current;
        setUnreadCount(0);
        setIsNearBottom(true);
        const distanceToEnd = element.scrollHeight - element.scrollTop - element.clientHeight;
        if (distanceToEnd <= BOTTOM_THRESHOLD_PX) {
            smoothScrollingRef.current = false;
            return;
        }
        const reducedMotion = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        if (reducedMotion || !element.scrollTo) {
            smoothScrollingRef.current = false;
            pinToBottom(element);
            return;
        }
        smoothScrollingRef.current = true;
        element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
    }, [pinToBottom]);

    const showScrollToBottom = autoFollow && !isNearBottom;

    return {
        scrollRef,
        contentRef,
        showScrollToBottom,
        unreadCount,
        scrollToBottom,
        onWheel,
        onTouchStart,
        onTouchMove,
        onTouchEnd,
        onTouchCancel,
        onScroll,
    };
}
