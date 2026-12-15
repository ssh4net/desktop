import * as path from 'path'
import * as webpack from 'webpack'
import HtmlWebpackPlugin from 'html-webpack-plugin'

/**
 * Build for the sidecar-backed window.
 *
 * `target: 'web'` is deliberate: this bundle must not need Node integration, so
 * a stray `fs`, `path`, or `electron` import fails the build instead of
 * shipping. The Electron renderer keeps its own configs.
 */
const config: webpack.Configuration = {
  name: 'sidecar',
  mode: 'development',
  devtool: 'source-map',
  target: 'web',
  entry: {
    sidecar: path.resolve(__dirname, 'src', 'ui', 'sidecar', 'index'),
  },
  output: {
    filename: '[name].js',
    path: path.resolve(__dirname, '..', 'out', 'sidecar'),
  },
  resolve: {
    extensions: ['.js', '.ts', '.tsx'],
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        include: path.resolve(__dirname, 'src'),
        exclude: /node_modules/,
        use: [{ loader: 'ts-loader' }],
      },
      {
        test: /\.(scss|css)$/,
        use: ['style-loader', 'css-loader', 'sass-loader'],
      },
    ],
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'static', 'sidecar.html'),
      chunks: ['sidecar'],
      filename: 'index.html',
    }),
  ],
  infrastructureLogging: { level: 'error' },
}

// eslint-disable-next-line no-restricted-syntax
export default config
