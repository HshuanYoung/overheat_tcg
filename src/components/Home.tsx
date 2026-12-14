import { getAuthToken, getAuthUser, webFetch } from '../auth';
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ShoppingBag, Layout, CreditCard, GalleryHorizontalEnd, Download } from 'lucide-react';
import { motion } from 'motion/react';
import { RAY_CARDS } from '../data/customization';
import { readJsonResponse } from '../lib/http';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';
export const Home: React.FC = () => {
  const [favoriteCard, setFavoriteCard] = useState<any>(null);
  const uid = getAuthUser()?.uid;

  useEffect(() => {
    const loadProfile = async () => {
      if (!uid) {
        setFavoriteCard(RAY_CARDS[0]);
        return;
      }
      try {
        const res = await webFetch(`${BACKEND_URL}/api/user/profile`, {
          headers: { Authorization: `Bearer ${getAuthToken()}` }
        });
        const data = await readJsonResponse(res);
        if (data?.favoriteCardId) {
          const card = RAY_CARDS.find(c => c.id === data.favoriteCardId);
          setFavoriteCard(card || RAY_CARDS[0]);
        } else {
          setFavoriteCard(RAY_CARDS[0]);
        }
      } catch (e) {
        console.error(e);
        setFavoriteCard(RAY_CARDS[0]);
      }
    };
    loadProfile();
  }, [uid]);

  return (
    <div className="relative h-screen w-full overflow-hidden bg-black flex items-center">
      <div
        className="absolute inset-0 z-0 opacity-30 transition-all duration-1000"
        style={{
          backgroundImage: `url("${favoriteCard?.url || '/assets/fav_card/fav_card.jpg'}")`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          filter: 'blur(2px)',
        }}
      />

      <div className="absolute inset-0 bg-gradient-to-r from-black via-black/70 to-black/40 z-10" />

      <div className="relative z-20 px-6 md:pl-16 flex flex-col gap-6 w-full max-w-2xl max-h-screen overflow-y-auto py-20">
        <h1 className="text-3xl font-black tracking-tight">卡牌与卡组管理</h1>
        <MenuButton title="我的卡组" icon={<Layout className="w-6 h-6" />} description="组建、导入与分享卡组" to="/collection?tab=DECKS" />
        <MenuButton title="我的收藏" icon={<CreditCard className="w-6 h-6" />} description="查看、制作和分解卡牌，管理卡背与雷亚卡" to="/collection?tab=CARDS" />
        <MenuButton title="卡牌商店" icon={<ShoppingBag className="w-6 h-6" />} description="购买卡包并扩充收藏" to="/store" />
        <MenuButton title="套牌广场" icon={<GalleryHorizontalEnd className="w-6 h-6" />} description="发布、预览全服卡组" to="/deck-square" />
        <a href="/#download" className="inline-flex items-center gap-2 text-sm text-zinc-300 hover:text-white">
          <Download className="h-4 w-4" />下载 Windows 或安卓客户端，使用已保存的卡组对战
        </a>
      </div>

      <div className="absolute bottom-12 right-6 md:right-12 z-20 text-right pointer-events-none hidden md:block">
        <p className="text-zinc-500 text-[10px] md:text-xs italic tracking-widest mb-2">“在神蚀的创痕中，寻找最后的希望。”</p>
      </div>
    </div>
  );
};

const MenuButton = ({ title, icon, description, to }: { title: string; icon: React.ReactNode; description: string; to: string }) => (
  <Link to={to}>
    <motion.div
      whileHover={{ x: 16, scale: 1.01 }}
      whileTap={{ scale: 0.98 }}
      className="p-5 rounded-r-full border-l-4 border-red-600 cursor-pointer w-full max-w-[420px] bg-zinc-900/60 hover:bg-red-600/20 group transition-all"
    >
      <div className="flex items-center gap-5">
        <div className="p-3.5 rounded-full bg-black/50 group-hover:bg-red-600 transition-colors">{icon}</div>
        <div>
          <h2 className="text-2xl font-black italic tracking-tighter">{title}</h2>
          <p className="text-zinc-400 text-xs tracking-wider">{description}</p>
        </div>
      </div>
    </motion.div>
  </Link>
);
