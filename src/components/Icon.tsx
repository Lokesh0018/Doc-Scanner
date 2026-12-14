import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

/**
 * My Doc Scanner line icon set — 24×24 grid, 1.75 stroke, round caps/joins (DESIGN_SPEC §5).
 * Icons are decorative by default; the pressable that contains them carries the label.
 */
export type IconName =
  | 'scan'
  | 'image'
  | 'camera'
  | 'flash'
  | 'flashOff'
  | 'close'
  | 'back'
  | 'check'
  | 'chevronRight'
  | 'plus'
  | 'trash'
  | 'rotate'
  | 'crop'
  | 'wand'
  | 'sliders'
  | 'reset'
  | 'grip'
  | 'file'
  | 'share'
  | 'open'
  | 'download'
  | 'settings'
  | 'more'
  | 'alert'
  | 'info'
  | 'eye'
  | 'pages'
  | 'arrowUp'
  | 'arrowDown'
  | 'copy'
  | 'edit'
  | 'lock'
  | 'search'
  | 'mail'
  | 'user'
  | 'laptop'
  | 'link';

type Props = { name: IconName; size?: number; color: string; strokeWidth?: number };

export function Icon({ name, size = 24, color, strokeWidth = 1.75 }: Props) {
  const s = {
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      {renderGlyph(name, s, color)}
    </Svg>
  );
}

type S = {
  stroke: string;
  strokeWidth: number;
  strokeLinecap: 'round';
  strokeLinejoin: 'round';
  fill: string;
};

function renderGlyph(name: IconName, s: S, color: string) {
  switch (name) {
    case 'scan':
      return (
        <>
          <Path
            d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"
            {...s}
          />
          <Path d="M8 12h8" {...s} />
        </>
      );
    case 'image':
      return (
        <>
          <Rect x="3.5" y="4.5" width="17" height="15" rx="2" {...s} />
          <Circle cx="9" cy="10" r="1.6" {...s} />
          <Path d="M4 17l4.5-4.5 3.5 3.5 2.5-2.5L20 18.5" {...s} />
        </>
      );
    case 'camera':
      return (
        <>
          <Path
            d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"
            {...s}
          />
          <Circle cx="12" cy="12.5" r="3.5" {...s} />
        </>
      );
    case 'flash':
      return <Path d="M13 3L5.5 13.5H12L11 21l7.5-10.5H12z" {...s} />;
    case 'flashOff':
      return (
        <>
          <Path d="M13 3l-2.6 3.6M8.1 9.8L5.5 13.5H12L11 21l3.4-4.8M16.3 12.9l2.2-2.4H13" {...s} />
          <Path d="M4 4l16 16" {...s} />
        </>
      );
    case 'close':
      return <Path d="M6 6l12 12M18 6L6 18" {...s} />;
    case 'back':
      return <Path d="M15 5l-7 7 7 7" {...s} />;
    case 'check':
      return <Path d="M5 12.5l4.5 4.5L19 7.5" {...s} />;
    case 'chevronRight':
      return <Path d="M9.5 6l6 6-6 6" {...s} />;
    case 'plus':
      return <Path d="M12 5v14M5 12h14" {...s} />;
    case 'trash':
      return (
        <>
          <Path d="M4.5 7h15M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7" {...s} />
          <Path
            d="M6.5 7l.8 11.6A1.5 1.5 0 0 0 8.8 20h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7M10 11v5M14 11v5"
            {...s}
          />
        </>
      );
    case 'rotate':
      return (
        <>
          <Path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" {...s} />
          <Path d="M4.5 4.5v4h4" {...s} />
        </>
      );
    case 'crop':
      return <Path d="M7 3v13a1 1 0 0 0 1 1h13M3 7h13a1 1 0 0 1 1 1v13" {...s} />;
    case 'wand':
      return (
        <>
          <Path d="M5 19L15.5 8.5M13.5 6.5l4 4" {...s} />
          <Path d="M18 3v3M16.5 4.5h3M7 4v2M6 5h2M20 13v2M19 14h2" {...s} />
        </>
      );
    case 'sliders':
      return (
        <>
          <Path d="M5 7h8M17 7h2M5 17h2M11 17h8" {...s} />
          <Circle cx="15" cy="7" r="2" {...s} />
          <Circle cx="9" cy="17" r="2" {...s} />
        </>
      );
    case 'reset':
      return (
        <>
          <Path d="M19.5 12A7.5 7.5 0 1 1 17.3 6.7" {...s} />
          <Path d="M19.5 4.5v4h-4" {...s} />
        </>
      );
    case 'grip':
      return (
        <>
          {[8, 12, 16].map(y => (
            <React.Fragment key={y}>
              <Circle cx="9" cy={y} r="1" fill={color} />
              <Circle cx="15" cy={y} r="1" fill={color} />
            </React.Fragment>
          ))}
        </>
      );
    case 'file':
      return (
        <>
          <Path
            d="M7 3.5h7l4.5 4.5v11a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z"
            {...s}
          />
          <Path d="M14 3.5V8h4.5M9 12.5h6M9 16h4" {...s} />
        </>
      );
    case 'share':
      return (
        <>
          <Path d="M12 3.5v11M8 7.5l4-4 4 4" {...s} />
          <Path
            d="M6.5 11H6a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-6A1.5 1.5 0 0 0 18 11h-.5"
            {...s}
          />
        </>
      );
    case 'open':
      return (
        <>
          <Path d="M13.5 4.5h6v6M19.5 4.5L11 13" {...s} />
          <Path
            d="M17 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 4 18.5v-10A1.5 1.5 0 0 1 5.5 7H10"
            {...s}
          />
        </>
      );
    case 'download':
      return <Path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14" {...s} />;
    case 'settings':
      return (
        <>
          <Circle cx="12" cy="12" r="3" {...s} />
          <Path
            d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3 1a7.5 7.5 0 0 0-2.6-1.5L14.2 2.6h-4l-.3 2.5a7.5 7.5 0 0 0-2.6 1.5l-2.3-1-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-1a7.5 7.5 0 0 0 2.6 1.5l.3 2.5h4l.3-2.5a7.5 7.5 0 0 0 2.6-1.5l2.3 1 2-3.4z"
            {...s}
          />
        </>
      );
    case 'more':
      return (
        <>
          <Circle cx="12" cy="5.5" r="1.3" fill={color} />
          <Circle cx="12" cy="12" r="1.3" fill={color} />
          <Circle cx="12" cy="18.5" r="1.3" fill={color} />
        </>
      );
    case 'alert':
      return (
        <>
          <Path
            d="M10.3 4.6L3.2 17a2 2 0 0 0 1.7 3h14.2a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0z"
            {...s}
          />
          <Path d="M12 9.5v4" {...s} />
          <Circle cx="12" cy="16.6" r="0.9" fill={color} />
        </>
      );
    case 'info':
      return (
        <>
          <Circle cx="12" cy="12" r="8.5" {...s} />
          <Path d="M12 11v5" {...s} />
          <Circle cx="12" cy="7.9" r="0.9" fill={color} />
        </>
      );
    case 'eye':
      return (
        <>
          <Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" {...s} />
          <Circle cx="12" cy="12" r="3" {...s} />
        </>
      );
    case 'pages':
      return (
        <>
          <Rect x="7.5" y="3.5" width="12" height="14" rx="1.5" {...s} />
          <Path d="M16.5 20.5H6A1.5 1.5 0 0 1 4.5 19V7" {...s} />
        </>
      );
    case 'arrowUp':
      return <Path d="M12 19V5M6 11l6-6 6 6" {...s} />;
    case 'arrowDown':
      return <Path d="M12 5v14M6 13l6 6 6-6" {...s} />;
    case 'copy':
      return (
        <>
          <Rect x="8.5" y="8.5" width="11" height="11" rx="1.5" {...s} />
          <Path
            d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"
            {...s}
          />
        </>
      );
    case 'edit':
      return (
        <>
          <Path d="M4.5 19.5l1-4L15.8 5.2a2 2 0 0 1 2.9 0l.1.1a2 2 0 0 1 0 2.9L8.5 18.5z" {...s} />
          <Path d="M14 7l3 3" {...s} />
        </>
      );
    case 'search':
      return (
        <>
          <Circle cx="11" cy="11" r="6.5" {...s} />
          <Path d="M16 16l4.5 4.5" {...s} />
        </>
      );
    case 'lock':
      return (
        <>
          <Rect x="5" y="10.5" width="14" height="10" rx="2" {...s} />
          <Path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" {...s} />
        </>
      );
    case 'mail':
      return (
        <>
          <Rect x="3.5" y="5.5" width="17" height="13" rx="2" {...s} />
          <Path d="M4 7l8 6 8-6" {...s} />
        </>
      );
    case 'user':
      return (
        <>
          <Circle cx="12" cy="8.5" r="3.5" {...s} />
          <Path d="M5 19.5a7 7 0 0 1 14 0" {...s} />
        </>
      );
    case 'laptop':
      return (
        <>
          <Rect x="5" y="5.5" width="14" height="9.5" rx="1.5" {...s} />
          <Path d="M3 18.5h18" {...s} />
        </>
      );
    case 'link':
      return (
        <>
          <Path d="M10 13.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1" {...s} />
          <Path d="M14 10.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1" {...s} />
        </>
      );
  }
}
