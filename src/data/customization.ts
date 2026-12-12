import defaultCardBackUrl from '../../assets/card_bg/default_card_bg.jpg';

// Deployments can mount the optional artwork separately from the Git checkout.
const cardBackImages = import.meta.glob<string>('../../assets/card_bg/card_bg_[1-4].jpg', {
  eager: true, query: '?url', import: 'default'
});
const cardBackUrl = (number: number) => {
  const path = `/assets/card_bg/card_bg_${number}.jpg`;
  return cardBackImages[`../..${path}`] ?? path;
};

export const RAY_CARDS = [
  { id: 'fav_card', name: '默认雷亚卡', url: '/assets/fav_card/fav_card.jpg' },
  { id: 'fav_card_1', name: '雷亚卡:风花', url: '/assets/fav_card/fav_card_1.jpg' },
  { id: 'fav_card_2', name: '雷亚卡:真理', url: '/assets/fav_card/fav_card_2.jpg' },
  { id: 'fav_card_3', name: '雷亚卡:萨拉拉', url: '/assets/fav_card/fav_card_3.jpg' },
  { id: 'fav_card_4', name: '雷亚卡:王女', url: '/assets/fav_card/fav_card_4.jpg' },
  { id: 'fav_card_5', name: '雷亚卡:小天使', url: '/assets/fav_card/fav_card_5.jpg' },
];

export const CARD_BACKS = [
  { id: 'default', name: '经典', url: defaultCardBackUrl },
  { id: 'back_1', name: '萨拉拉', url: cardBackUrl(1) },
  { id: 'back_2', name: '小天使', url: cardBackUrl(2) },
  { id: 'back_3', name: '真理', url: cardBackUrl(3) },
  { id: 'back_4', name: '万圣节', url: cardBackUrl(4) },
];

export const DEFAULT_CARD_BACK_URL = defaultCardBackUrl;
