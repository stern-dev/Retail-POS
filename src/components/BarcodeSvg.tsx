import React, { useMemo } from 'react';
import { encodeCode128B } from '../lib/barcodeSvg';

interface BarcodeSvgProps {
  value: string;
  barHeight?: number;
  showValueText?: boolean;
  className?: string;
}

export const BarcodeSvg: React.FC<BarcodeSvgProps> = ({
  value,
  barHeight = 44,
  showValueText = true,
  className = '',
}) => {
  const encoded = useMemo(() => encodeCode128B(value), [value]);

  return (
    <div className={`inline-flex flex-col items-center justify-center w-full ${className}`}>
      <svg
        role="img"
        aria-label={`Barcode ${encoded.encodedValue}`}
        viewBox={`0 0 ${encoded.totalModules} ${barHeight}`}
        preserveAspectRatio="none"
        className="w-full h-auto block bg-white"
        style={{ shapeRendering: 'crispEdges' }}
      >
        <rect x={0} y={0} width={encoded.totalModules} height={barHeight} fill="#FFFFFF" />
        {encoded.bars.map((bar, idx) => (
          <rect
            key={idx}
            x={bar.x}
            y={0}
            width={bar.width}
            height={barHeight}
            fill="#000000"
          />
        ))}
      </svg>
      {showValueText && (
        <span className="mt-1 font-mono text-[10px] leading-none tracking-[0.14em] text-black font-semibold select-all">
          {encoded.encodedValue}
        </span>
      )}
    </div>
  );
};
