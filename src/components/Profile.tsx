import React from 'react';
import { ArrowLeft, Settings } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

export const Profile: React.FC = () => {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-black px-4 py-8 text-white md:px-8 md:py-12">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 pt-12 md:pt-16">
        <SettingsRowButton
          title="返回"
          description="回到网页管理"
          icon={<ArrowLeft className="h-5 w-5" />}
          onClick={() => navigate('/web')}
        />

        <section className="rounded-lg border border-white/10 bg-zinc-950/80 p-5">
          <h1 className="mb-4 flex items-center gap-3 text-lg font-bold">
            <Settings className="h-5 w-5 text-red-400" /> 个性化设置
          </h1>
          <div className="flex flex-col gap-2">
            <Link className="rounded-lg bg-white/5 p-4 hover:bg-white/10" to="/collection?tab=BACKS">更换卡背</Link>
            <Link className="rounded-lg bg-white/5 p-4 hover:bg-white/10" to="/collection?tab=RAY_CARDS">更换雷亚卡背景</Link>
          </div>
        </section>
      </div>
    </div>
  );
};

const SettingsRowButton = ({
  title,
  description,
  icon,
  onClick
}: {
  title: string;
  description: string;
  icon: React.ReactNode;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full items-center gap-4 rounded-lg border border-white/10 bg-zinc-950/80 px-5 py-4 text-left transition-colors hover:border-red-500/40 hover:bg-zinc-900 md:px-6"
  >
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 text-zinc-300">
      {icon}
    </span>
    <span className="min-w-0">
      <span className="block text-sm font-bold text-white">{title}</span>
      <span className="block text-sm text-zinc-500">{description}</span>
    </span>
  </button>
);
