// 장표를 더블클릭으로 열 수 있는 HTML 파일 하나로 묶는다 (서버 없이 열 때용)
// 실행: node server/deck-bundle.js [서버주소] [출력파일]
//   예) node server/deck-bundle.js http://192.168.145.140:3000 WINK-장표.html
// - 폰트·CSS·JS·슬라이드를 모두 안에 넣는다. [영상] 파일은 media/ 폴더를 같은 위치에 두면 된다.
// - 안경 사진은 지정한 서버의 /frame.jpg 를 2초마다 받아 온다.
const fs = require('fs');
const path = require('path');
const deck = path.join(__dirname, 'public', 'deck');
const server = process.argv[2] || '';
const out = process.argv[3] || path.join(process.cwd(), 'WINK-장표.html');
const read = (f) => fs.readFileSync(path.join(deck, f), 'utf8');
const font = fs.readFileSync(path.join(deck, 'fonts', 'PretendardVariable.woff2')).toString('base64');
const css = read('deck.css').replace("url('fonts/PretendardVariable.woff2')", `url(data:font/woff2;base64,${font})`);
const slides = JSON.parse(read('slides/manifest.json')).map((f) => read(`slides/${f}`));
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');
let html = read('index.html')
  .replace('<link rel="stylesheet" href="deck.css">', () => `<style>\n${css}\n</style>`)
  .replace('<script src="live.js"></script>', () => `<script>window.WINK_DEFAULT_SERVER = ${JSON.stringify(server)};\nwindow.DECK_SLIDES = ${safe(JSON.stringify(slides))};</script>\n<script>\n${safe(read('live.js'))}\n</script>`)
  .replace('<script src="deck.js"></script>', () => `<script>\n${safe(read('deck.js'))}\n</script>`);
fs.writeFileSync(out, html);
console.log(`만들었어요: ${out} (${(html.length / 1024 / 1024).toFixed(1)}MB, 슬라이드 ${slides.length}장, 서버 ${server || '같은 주소'})`);
