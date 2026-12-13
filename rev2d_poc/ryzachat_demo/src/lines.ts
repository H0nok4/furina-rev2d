/**
 * Canned replies of the simulated chat turn (shared with tools/pregen_voice.ts).
 * stateId is the mood she settles into; voice (default: stateId) is the delivery of the line.
 *
 * A line may carry expression tags, e.g. "{panic}诶？！{cry}呜……": the tag is neither shown nor
 * voiced; the face changes when the typewriter reaches it (names: EXPRESSIONS in performer.ts).
 * `ja` is the Japanese line (voiced by the local GPT-SoVITS), with the tags at the same beats.
 * Write a word in kana where pyopenjtalk misreads it (check: tools/pregen_voice_ja.ts --check).
 */
export type Lang = 'zh' | 'ja';

export const REPLIES: { stateId: string; voice?: string; test: RegExp; text: string; ja: string }[] = [
  {
    stateId: 'welcome',
    voice: 'sparkle',
    test: /甜点|蛋糕|马卡龙|甜品|泡芙|下午茶|点心|布丁|零食|奶油|ケーキ|スイーツ|お菓子|おやつ|マカロン|甘い/,
    text: '{sparkle}蛋、蛋糕？！你是说现在就有吗？{happy}快端上来，本水神特许你今天坐头等席！',
    ja: '{sparkle}ケ、ケーキ？！今すぐ食べられるってこと？{happy}早く持ってきて！今日は特別に、一等席を許してあげる！',
  },
  {
    // caught out: panics first, then the act cracks and she ends up in tears
    stateId: 'shy',
    voice: 'cry',
    test: /假的|冒牌|骗子|不是神|装的|演的|露馅|审判|预言|偽物|ニセモノ|嘘つき|演技|神じゃない|審判|予言/,
    text: '{panic}诶？！谁、谁说我是装的！{shock}我可是货真价实的水神……{cry}呜，你为什么要这样怀疑我嘛……',
    ja: '{panic}えっ？！だ、誰が演技だって言ったの！{shock}僕は正真正銘の水神で…{cry}うぅ、どうしてそんなふうに疑うのさ…',
  },
  {
    stateId: 'shy',
    voice: 'cry',
    test: /难过|伤心|哭|累|辛苦|孤独|寂寞|五百年|悲しい|寂しい|さみしい|泣|疲れ|孤独/,
    text: '{cry}……你、你怎么知道的？{sob}其实这五百年……{happy}啊、不说了不说了！今天的演出要开心地落幕才行！',
    ja: '{cry}キ、キミ…どうしてそれを？{sob}本当は、この五百年…{happy}あっ、やめやめ！今日の公演は、楽しく幕を下ろさなきゃね！',
  },
  {
    stateId: 'annoyed',
    test: /讨厌|烦|吵|丑|无聊|滚|闭嘴|嫌い|うるさい|つまらない|うざい|黙れ/,
    text: '{annoyed}哈？竟敢这样跟水神说话！{pout}哼，看在你是观众的份上，这次就原谅你……仅此一次！',
    ja: '{annoyed}はあ？水神に向かって、その口の利き方は何！{pout}ふん、キミは観客だから、今回だけは許してあげる…今回だけだからね！',
  },
  {
    stateId: 'smug',
    voice: 'laugh',
    test: /厉害|最棒|了不起|天才|明星|偶像|女王|すごい|凄い|最高|天才|スター|アイドル/,
    text: '{laugh}啊哈哈哈！说得好！{smug}枫丹最闪耀的明星当然是我，这种事全世界都知道啦！',
    ja: '{laugh}あははは！よく言った！{smug}フォンテーヌで一番輝くスターは、もちろん僕さ。そんなの世界中が知ってるよ！',
  },
  {
    stateId: 'surprised',
    test: /吓|突然|哇|惊|秘密|真相|坏了|びっくり|驚|秘密|真実|わっ/,
    text: '{shock}诶？！等、等一下！{panic}这种事怎么可以毫无预警地突然说出来啊！',
    ja: '{shock}えっ？！ま、待って！{panic}そんなこと、なんの前触れもなく急に言わないでよ！',
  },
  {
    stateId: 'shy',
    test: /喜欢|可爱|漂亮|美|夸|爱|害羞|笨蛋|脸红|好き|可愛い|かわいい|綺麗|きれい|美しい|照れ/,
    text: '{flustered}唔……突、突然说这种话干什么啦！{happy}好吧，看在你这么诚恳的份上，我就勉为其难收下这份赞美咯！',
    ja: '{flustered}うぅ…きゅ、急にそんなこと言わないでよ！{happy}まあ、キミがそこまで言うなら、その褒め言葉、仕方なく受け取ってあげる！',
  },
  {
    stateId: 'smug',
    test: /强|水神|剧场|演出|教|听|強い|水神|劇場|舞台|公演|教えて/,
    text: '{smug}哼哼，算你识货！{laugh}枫丹最闪耀的明星可不是浪得虚名的，好好记住这一刻吧！',
    ja: '{smug}ふふん、見る目があるじゃないか！{laugh}フォンテーヌ一のスターの名は伊達じゃないんだ。この瞬間をしっかり覚えておきたまえ！',
  },
  {
    stateId: 'welcome',
    test: /你好|早|晚|欢迎|茶|来|玩|こんにちは|こんばんは|おはよう|はじめまして|よろしく|お茶|紅茶/,
    text: '欢迎来到我的舞台！{happy}正好红茶和小蛋糕刚端上来，今天想聊点什么剧本呢？',
    ja: 'ようこそ、僕の舞台へ！{happy}ちょうど紅茶とケーキが届いたところだよ。今日はどんな脚本の話をしようか？',
  },
];

/** Reply to anything else (the Japanese one does not quote the message, so it can be voiced ahead). */
export const FALLBACK_JA = 'ふむ、なかなか面白いセリフじゃないか！それじゃあ、ここからは僕が、この会話をリードしてあげよう！';

export function pickReplyForMessage(msg: string): { stateId: string; voice: string; text: string; ja: string } {
  const hit = REPLIES.find((r) => r.test.test(msg));
  if (hit) return { stateId: hit.stateId, voice: hit.voice ?? hit.stateId, text: hit.text, ja: hit.ja };
  return {
    stateId: 'smug',
    voice: 'smug',
    text: `“${msg.slice(0, 18)}${msg.length > 18 ? '…' : ''}”——嗯，挺有意思的台词嘛！那么接下来就由我来主导这场对话吧！`,
    ja: FALLBACK_JA,
  };
}

/** Split a line into its spoken text and its expression cues (character index -> expression). */
export function parseLine(raw: string): { text: string; emotes: { at: number; name: string }[] } {
  const emotes: { at: number; name: string }[] = [];
  let text = '';
  for (const part of raw.split(/(\{[a-z]+\})/)) {
    const m = /^\{([a-z]+)\}$/.exec(part);
    if (m) emotes.push({ at: [...text].length, name: m[1] });
    else text += part;
  }
  return { text, emotes };
}

/** Voiced reactions to touches, one per escalation level (mood = delivery of the voice). */
export const TOUCH_LINES: Record<'head' | 'face' | 'body', { mood: string; lines: string[]; ja: string[] }> = {
  head: {
    mood: 'shy',
    lines: ['嗯……摸头的话，就勉强允许你一下好了。', '唔、头发会乱掉的啦……不过，再一下下也行。', '哼哼，今天的特别服务就到此为止啦！'],
    ja: ['んん…頭を撫でるくらいなら、ちょっとだけ許してあげる。', 'うぅ、髪が乱れちゃうってば…でも、もうちょっとだけならいいよ。', 'ふふん、今日の特別サービスはここまでだよ！'],
  },
  face: {
    mood: 'surprised',
    lines: ['呀！不、不许戳我的脸啦！', '喂！我的脸可不是什么道具！', '哼！不理你了！'],
    ja: ['ひゃっ！ほ、ほっぺをつつかないでよ！', 'ちょっと！僕の顔は小道具じゃないんだよ！', 'ふん！もう知らない！'],
  },
  body: {
    mood: 'surprised',
    lines: ['哇啊！在舞台上要注意礼仪！', '你、你在做什么啊！', '再这样我可要生气了哦！'],
    ja: ['わあっ！舞台の上ではマナーを守ってよ！', 'な、何してるのさ！', 'これ以上やったら、本気で怒るからね！'],
  },
};
