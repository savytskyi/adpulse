import type { CSSProperties } from 'react';
import { FaLinkedinIn } from 'react-icons/fa6';
import { FaFacebookF, FaFacebookMessenger, FaInstagram, FaTelegramPlane, FaWhatsapp } from 'react-icons/fa';
import type { IconType } from 'react-icons';
import { SiDiscord, SiGoogle, SiMeta, SiReddit, SiSlack, SiThreads, SiTiktok, SiX, SiYoutube } from 'react-icons/si';
import { getPlatformLabel } from '../lib/reportTable';

const platformIcons: Partial<Record<string, IconType>> = {
  meta: SiMeta,
  meta_ads: SiMeta,
  google: SiGoogle,
  google_ads: SiGoogle,
  tiktok: SiTiktok,
  tiktok_ads: SiTiktok,
  linkedin: FaLinkedinIn,
  linkedin_ads: FaLinkedinIn,
  reddit: SiReddit,
  reddit_ads: SiReddit,
  x: SiX,
  threads: SiThreads,
  instagram: FaInstagram,
  instagram_messaging: FaInstagram,
  facebook_page: FaFacebookF,
  facebook_messenger: FaFacebookMessenger,
  telegram: FaTelegramPlane,
  telegram_messaging: FaTelegramPlane,
  whatsapp: FaWhatsapp,
  whatsapp_business: FaWhatsapp,
  whatsapp_business_messaging: FaWhatsapp,
  discord: SiDiscord,
  slack: SiSlack,
  youtube: SiYoutube,
};

export function PlatformIcon({
  platform,
  size = 16,
}: {
  platform: string;
  size?: number;
}) {
  const Icon = platformIcons[platform];
  const label = getPlatformLabel(platform);

  return (
    <span
      aria-hidden="true"
      className={`platform-icon platform-icon--${platform}`}
      style={{ '--platform-icon-size': `${size}px` } as CSSProperties}
    >
      {Icon ? <Icon /> : <span className="platform-icon__fallback">{label.slice(0, 1)}</span>}
    </span>
  );
}
