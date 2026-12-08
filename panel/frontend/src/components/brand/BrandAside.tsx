import infinixLogo from '@/assets/brand/infinix-logo.png';
import './BrandAside.css';

/* Dark brand panel with the animated routing diagram (login and subscription pages). */
export default function BrandAside({ className }: { className?: string }) {
  return (
    <aside className={['brand-aside', className].filter(Boolean).join(' ')} aria-hidden="true">
      <div className="aside-brand">
        <img src={infinixLogo} alt="" width={40} height={40} />
        <span>Infinix</span>
      </div>
      <svg className="aside-diagram" viewBox="0 0 320 220" fill="none">
        <path className="lane" d="M60 110 H150" />
        <path className="lane" d="M190 110 C230 110 230 40 280 40" />
        <path className="lane" d="M190 110 H280" />
        <path className="lane" d="M190 110 C230 110 230 180 280 180" />
        <circle className="pulse" r="3" cx="0" cy="0">
          <animateMotion dur="3s" repeatCount="indefinite" path="M60 110 H150" />
        </circle>
        <circle className="pulse" r="3" cx="0" cy="0">
          <animateMotion
            dur="3s"
            begin="0.6s"
            repeatCount="indefinite"
            path="M190 110 C230 110 230 40 280 40"
          />
        </circle>
        <circle className="pulse" r="3" cx="0" cy="0">
          <animateMotion dur="3s" begin="1.2s" repeatCount="indefinite" path="M190 110 H280" />
        </circle>
        <circle className="pulse" r="3" cx="0" cy="0">
          <animateMotion
            dur="3s"
            begin="1.8s"
            repeatCount="indefinite"
            path="M190 110 C230 110 230 180 280 180"
          />
        </circle>
        <rect className="node" x="24" y="92" width="36" height="36" rx="10" />
        <rect className="hub" x="150" y="86" width="48" height="48" rx="14" />
        <rect className="node" x="280" y="26" width="28" height="28" rx="8" />
        <rect className="node" x="280" y="96" width="28" height="28" rx="8" />
        <rect className="node" x="280" y="166" width="28" height="28" rx="8" />
      </svg>
    </aside>
  );
}
