import { animate, group, query, style, transition, trigger } from '@angular/animations';

export const FADE_ANIMATION_DURATION_MS = 180;
export const FADE_EXIT_DURATION_MS = 120;
export const FADE_TRANSLATE_DISTANCE_PX = 6;
export const TOAST_ENTER_DURATION_MS = 220;
export const TOAST_EXIT_DURATION_MS = 140;
export const OVERLAY_ENTER_DURATION_MS = 180;
export const OVERLAY_EXIT_DURATION_MS = 120;
export const ROUTE_LEAVE_DURATION_MS = 120;
export const ROUTE_ENTER_DURATION_MS = 220;
export const DISCLOSURE_ENTER_DURATION_MS = 220;
export const DISCLOSURE_EXIT_DURATION_MS = 180;

const EASE_ENTER = 'cubic-bezier(0.16, 1, 0.3, 1)';
const EASE_EXIT = 'cubic-bezier(0.4, 0, 1, 1)';

/**
 * Fade in/out animation with subtle vertical translation.
 * Ends with `transform: none` so fixed/sticky descendants are never trapped.
 * Usage: [@fadeInOut]
 */
export const fadeInOut = trigger('fadeInOut', [
  transition(':enter', [
    style({
      opacity: 0,
      transform: `translateY(${FADE_TRANSLATE_DISTANCE_PX}px)`,
    }),
    animate(
      `${FADE_ANIMATION_DURATION_MS}ms ${EASE_ENTER}`,
      style({
        opacity: 1,
        transform: 'none',
      }),
    ),
  ]),
  transition(':leave', [
    animate(
      `${FADE_EXIT_DURATION_MS}ms ${EASE_EXIT}`,
      style({
        opacity: 0,
        transform: `translateY(${FADE_TRANSLATE_DISTANCE_PX}px)`,
      }),
    ),
  ]),
]);

/**
 * Pure opacity fade for modal/drawer scrims and shell swaps.
 * Usage: [@backdropFade]
 */
export const backdropFade = trigger('backdropFade', [
  transition(':enter', [style({ opacity: 0 }), animate(`200ms ease-out`, style({ opacity: 1 }))]),
  transition(':leave', [animate(`140ms ease-in`, style({ opacity: 0 }))]),
]);

/**
 * Compact enter/leave animation for floating popovers (e.g. kitchen switcher).
 * Usage: [@popoverMotion]
 */
export const popoverMotion = trigger('popoverMotion', [
  transition(':enter', [
    style({
      opacity: 0,
      transform: 'translateY(-4px) scale(0.97)',
    }),
    animate(
      `${OVERLAY_ENTER_DURATION_MS}ms ${EASE_ENTER}`,
      style({
        opacity: 1,
        transform: 'none',
      }),
    ),
  ]),
  transition(':leave', [
    animate(
      `${OVERLAY_EXIT_DURATION_MS}ms ${EASE_EXIT}`,
      style({
        opacity: 0,
        transform: 'translateY(-2px) scale(0.98)',
      }),
    ),
  ]),
]);

/**
 * Enter/leave motion for toast notifications.
 * Usage: [@toastMotion]
 */
export const toastMotion = trigger('toastMotion', [
  transition(':enter', [
    style({
      opacity: 0,
      transform: 'translateY(10px) scale(0.97)',
    }),
    animate(
      `${TOAST_ENTER_DURATION_MS}ms ${EASE_ENTER}`,
      style({
        opacity: 1,
        transform: 'none',
      }),
    ),
  ]),
  transition(':leave', [
    animate(
      `${TOAST_EXIT_DURATION_MS}ms ${EASE_EXIT}`,
      style({
        opacity: 0,
        transform: 'scale(0.97)',
      }),
    ),
  ]),
]);

/**
 * Two-way smooth height & opacity glide for @if-gated inline disclosures.
 * Usage: [@disclosureMotion]
 */
export const disclosureMotion = trigger('disclosureMotion', [
  transition(':enter', [
    style({
      height: 0,
      opacity: 0,
      overflow: 'hidden',
      transform: 'translateY(-4px)',
    }),
    animate(
      `${DISCLOSURE_ENTER_DURATION_MS}ms ${EASE_ENTER}`,
      style({
        height: '*',
        opacity: 1,
        transform: 'none',
      }),
    ),
  ]),
  transition(':leave', [
    style({ overflow: 'hidden' }),
    animate(
      `${DISCLOSURE_EXIT_DURATION_MS}ms ${EASE_EXIT}`,
      style({
        height: 0,
        opacity: 0,
        transform: 'translateY(-4px)',
      }),
    ),
  ]),
]);

/**
 * Smooth compositor enter/leave for filtered grid cards and meal slots.
 * Usage: [@listItemMotion]
 */
export const listItemMotion = trigger('listItemMotion', [
  transition(':enter', [
    style({
      opacity: 0,
      transform: 'translateY(6px) scale(0.985)',
    }),
    animate(
      `200ms ${EASE_ENTER}`,
      style({
        opacity: 1,
        transform: 'none',
      }),
    ),
  ]),
  transition(':leave', [
    animate(
      `120ms ${EASE_EXIT}`,
      style({
        opacity: 0,
        transform: 'scale(0.98)',
      }),
    ),
  ]),
]);

/**
 * Smooth two-way row enter and slot collapse for checklist rows.
 * Usage: [@rowSlideCollapse]
 */
export const rowSlideCollapse = trigger('rowSlideCollapse', [
  transition(':enter', [
    style({
      opacity: 0,
      transform: 'translateY(4px) scale(0.99)',
    }),
    animate(
      `190ms ${EASE_ENTER}`,
      style({
        opacity: 1,
        transform: 'none',
      }),
    ),
  ]),
  transition(':leave', [
    style({ overflow: 'hidden' }),
    animate(
      `160ms ${EASE_EXIT}`,
      style({
        height: 0,
        minHeight: 0,
        paddingTop: 0,
        paddingBottom: 0,
        opacity: 0,
      }),
    ),
  ]),
]);

/**
 * Directional overlapping cross-fade route transition with zero blank frames.
 * Skips initial boot (`void => *` and `__init__ => *`) so content renders immediately.
 * Usage: [@routeTransition]="routeTransitionState()"
 */
export const routeTransition = trigger('routeTransition', [
  transition('void => *, __init__ => *', []),
  transition(
    '* => *',
    [
      style({ position: 'relative' }),
      query(
        ':leave',
        [
          style({
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            pointerEvents: 'none',
            zIndex: 0,
          }),
        ],
        { optional: true },
      ),
      query(
        ':enter',
        [
          style({
            position: 'relative',
            zIndex: 1,
            opacity: 0,
            transform: 'translate3d({{enterX}}, {{enterY}}, 0)',
          }),
        ],
        { optional: true },
      ),
      group([
        query(
          ':leave',
          [
            animate(
              `${ROUTE_LEAVE_DURATION_MS}ms ${EASE_EXIT}`,
              style({
                opacity: 0,
                transform: 'translate3d({{leaveX}}, {{leaveY}}, 0)',
              }),
            ),
          ],
          { optional: true },
        ),
        query(
          ':enter',
          [
            animate(
              `${ROUTE_ENTER_DURATION_MS}ms 15ms ${EASE_ENTER}`,
              style({
                opacity: 1,
                transform: 'none',
              }),
            ),
          ],
          { optional: true },
        ),
      ]),
    ],
    { params: { enterX: '0px', enterY: '8px', leaveX: '0px', leaveY: '-4px' } },
  ),
]);
