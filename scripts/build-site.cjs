const fs = require('node:fs');
const path = require('node:path');

const rootDirectory = path.resolve(__dirname, '..');
const outputDirectory = path.join(rootDirectory, 'dist');
const publicFiles = [
  'index.html',
  'games.html',
  'calculator.html',
  'analysis.html',
  'about.html',
  'contacts.html',
  'profile.html',
  'game.html',
  'data.json',
  'css/tailwind.generated.css',
  'css/match-estimate.css',
  'css/dota-match.css',
  'css/selfwork.css',
  'css/light-palette.css',
  'css/game-dashboard.css',
  'css/chess-viewer.css',
  'assets/icons/logo.min.svg',
  'assets/icons/analytics_icon.min.svg',
  'assets/icons/security_icon.min.svg',
  'assets/icons/profile_icon.min.svg',
  'assets/diagrams/chess-hanging-piece.svg',
  'assets/diagrams/cs2-angle-check.svg',
  'assets/diagrams/cs2-trade.svg',
  'assets/diagrams/dota2-fight-vision.svg',
  'assets/diagrams/dota2-late-rotation.svg',
  'assets/images/hero.webp',
  'assets/images/hero-480.webp',
  'assets/images/hero-960.webp',
  'assets/images/hero-1200.webp',
  'assets/images/hero-1600.webp',
  'assets/images/hero-2400.webp',
  'assets/images/hero-image-dark-alpha-480.webp',
  'assets/images/hero-image-dark-alpha-960.webp',
  'assets/images/hero-image-dark-alpha-1200.webp',
  'assets/images/hero-image-dark-alpha-1600.webp',
  'assets/images/hero-image-light-alpha-480.webp',
  'assets/images/hero-image-light-alpha-960.webp',
  'assets/images/hero-image-light-alpha-1200.webp',
  'assets/images/hero-image-light-alpha-1600.webp',
  'assets/js/theme-init.js',
  'assets/js/selfwork-pages.js',
  'assets/js/profile-core.js',
  'assets/js/profile.js',
  'assets/js/game-dashboard-core.js',
  'assets/js/game-match-core.js',
  'assets/js/game-dashboard.js',
  'assets/js/chess-viewer-core.js',
  'assets/js/chess-viewer-service.js',
  'assets/js/chess-viewer.js',
  'assets/js/gallery-loader.js',
  'assets/js/match-estimate.js',
  'assets/js/dota-match.js',
  'assets/js/match-analyzer.js',
  'assets/js/validation.js',
  'assets/js/gallery.js',
];

fs.rmSync(outputDirectory, { recursive: true, force: true });

for (const relativePath of publicFiles) {
  const sourcePath = path.join(rootDirectory, ...relativePath.split('/'));
  const outputPath = path.join(outputDirectory, ...relativePath.split('/'));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.copyFileSync(sourcePath, outputPath);
}

const chessModuleSource = path.join(rootDirectory, 'node_modules', 'chess.js', 'dist', 'esm', 'chess.js');
const chessModuleOutput = path.join(outputDirectory, 'assets', 'vendor', 'chess.js');
fs.mkdirSync(path.dirname(chessModuleOutput), { recursive: true });
fs.copyFileSync(chessModuleSource, chessModuleOutput);
