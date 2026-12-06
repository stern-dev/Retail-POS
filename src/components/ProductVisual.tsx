import { useState } from 'react';
import { Package } from 'lucide-react';

interface ProductVisualProps {
  imageUrl: string;
  name: string;
  category: string;
  sku: string;
  className?: string;
}

export function ProductVisual({ imageUrl, name, category, sku, className = '' }: ProductVisualProps) {
  const [failed, setFailed] = useState(false);

  if (imageUrl && !failed) {
    return (
      <div className={`relative overflow-hidden bg-[#141820] ${className}`}>
        <img
          src={imageUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br from-[#161B24] via-[#12161D] to-[#0D1016] flex flex-col justify-between p-4 ${className}`}
    >
      <div className="flex items-center justify-between text-[#64748B]">
        <span className="font-mono text-[11px] tracking-wider uppercase truncate">{sku}</span>
        <Package className="w-4 h-4 text-amber-500/70 shrink-0" />
      </div>
      <div>
        <p className="text-[11px] text-[#64748B] truncate">{category}</p>
        <p className="text-sm font-medium text-[#CBD5E1] line-clamp-2 mt-0.5">{name}</p>
      </div>
    </div>
  );
}
