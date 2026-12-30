---
title: ファームウェアのコンパイル
---

# ファームウェアのコンパイル

ファームウェアを更新したりカスタマイズしたりするには、ご自身の環境でファームウェアをビルドして、ボードに書き込みます。MCUは[Arduino Zero](https://docs.arduino.cc/hardware/zero)互換なので、ファームウェアはArduino互換のプロジェクトとしてビルドします。おすすめの方法はPlatformIOです。Arduino IDEも使えます。

ソースコードは[GitHubのリポジトリ](https://github.com/ponoor/step-series-universal-firmware)に、各バージョンは[Releases](https://github.com/ponoor/step-series-universal-firmware/releases)のページにあります。リリースには、すぐに使えるバイナリファイル（`.bin`）はありません。ファームウェアをビルドして、USBのブートローダで書き込みます。このページの手順は、リポジトリのREADMEに従っています。

## PlatformIOでコンパイルする（おすすめ） {#platformio}

ファームウェアは、[PlatformIO](https://platformio.org/)（Arduinoフレームワーク）で開発しています。リポジトリをクローンするか、ZIPでダウンロードして解凍し、そのフォルダをPlatformIOで開きます。初めてコンパイルするときに、必要なものが`platformio.ini`から自動でインストールされます。

![file](../../assets/images/image-1648187813165.png)

### ボードの選び方 {#select-board}

PlatformIOでは、`platformio.ini`の**環境**でボードを選びます。`step400`、`step800`、`step100`、`step200`のどれかです（v2.1.0までは、`src/boardsDef.h`の1行のコメントを外してボードを選んでいました。PlatformIOでは、この方法は使いません）。

- `platformio.ini`の`default_envs`をお使いのボードにして、VS CodeのPlatformIOのボタン、または`pio run`と`pio run -t upload`でビルドと書き込みをします。

  ```ini
  [platformio]
  default_envs = step800
  ```

- または、そのたびに環境を選びます。`pio run -e step800 -t upload`を実行するか、VS Codeの画面下部のバーで環境を選びます（[VS Codeで環境を選ぶ](#vscode-env)をご覧ください）。
- `boardsDef.h`のボードの行は、すべてコメントアウトのままにしてください。両方でボードを指定しないでください。v2.3.0からは、2つ以上のボードが選ばれると（`boardsDef.h`と環境の両方、または複数の`-D`フラグ）、ビルドが`#error "More than one board is selected (boardsDef.h / -D flags): select one"`のエラーで停止します。
- 以前のバージョンの環境`zeroUSB`は残してあり、STEP400用にビルドします。
- 複数のボードをつないでいるときは、環境にポートを足してください。たとえば、`[env:step800]`の下に`upload_port = /dev/cu.usbmodem1101`と書きます。

ドライバのライブラリは、`platformio.ini`のとおり、GitHubのタグのZIPから取得します。PlatformIOのレジストリからはインストールしないでください。

### VS Codeで環境を選ぶ {#vscode-env}

VS Codeでは、画面の一番下にあるバーで、ビルドする環境を選びます。

1. バーの`Default (step-series-unified-firmware)`の部分（下の図で強調されている部分）をクリックします。

    ![VS Codeの画面下部のバー。PlatformIOの環境の表示`Default (step-series-unified-firmware)`が強調されている](../../assets/images/vscode-platformio-status-bar.png)

2. 環境の一覧が開きます。お使いのボードに合う環境をクリックします。

    ![VS Codeの環境の一覧。`Default`、`env:step400`、`env:step800`などが並んでいる](../../assets/images/vscode-platformio-env-list.png)

    | ボード | 選ぶ環境 |
    | --- | --- |
    | STEP400 | `env:step400` |
    | STEP800 | `env:step800` |
    | STEP100、STEP200 | `env:step100`、`env:step200`（Arduino M0のボードは`env:step100_m0`、`env:step200_m0`） |

3. 選ぶと、バーの表示が、選んだ環境に変わります。ビルドは✓のアイコン（PlatformIO: Build）、書き込みは→のアイコン（PlatformIO: Upload）で行います。

- `Default`を選ぶと、`platformio.ini`の`default_envs`にある環境をまとめてビルドします。v2.4.0では、`step400`と`step800`の両方です。ボードに書き込むときは、ボードに合う環境を1つ選んでください。
- 一覧には、このほかの環境も並びます。`env:zeroUSB`は以前のバージョンの環境で、STEP400用にビルドします。`env:native`は試験用で、ボードには書き込めません。名前に`_devlib`が付く環境は開発者用、`_proto_`が付く環境は試作ボード用です。これらは選ばないでください。
- 図の`step-series-unified-firmware`は、開いているフォルダの名前です。図を撮ったPCでのフォルダ名で、GitHubのリポジトリ名（`step-series-universal-firmware`）とは違います。リポジトリをクローンしたときのフォルダ名は、リポジトリ名になります。

## Arduino IDEでコンパイルする {#arduino-ide}

Arduino IDEは、PlatformIOより手作業が多くなります。

1. IDEのボードマネージャで、**Arduino SAMD Boards**のコアをインストールします。<https://docs.arduino.cc/hardware/zero>の「Quick Start」をご覧ください。
2. ライブラリ（下記）を、ライブラリマネージャでインストールします。インストールの方法は<https://www.arduino.cc/en/guide/libraries>にあります。
3. 最新の[リリース](https://github.com/ponoor/step-series-universal-firmware/releases)の「Assets」から`step-series-universal-firmware.zip`をダウンロードして解凍します。フォルダの中にスケッチがあるので、`.ino`ファイルをArduino IDEで開きます。

   ![file](../../assets/images/image-1643348613641.png)

4. `boardsDef.h`でボードを選びます。ファイルの先頭にあるボードの行のうち、1つの行頭の`//`を外します。STEP400の場合は次のようになります。ボードを何も選ばないと、STEP400（`STEP400_R1`）になります。2つ以上の`//`を外すと、ビルドが`More than one board is selected`のエラーで停止します（v2.3.0以降）。

   ```c
   // Products
   #define STEP400_R1
   // #define STEP800_R1

   // X-Nucleos
   // #define STEP100_R1 // X-NUCLEO-IHM03A1, PowerSTEP01 x1
   // #define STEP200_R1 // X-NUCLEO-IHM02A1, L6470 x2
   ```

5. 「Tools」->「Board」から「Arduino Zero（Native USB Port）」を選んで、コンパイルします。エラーがなければ、ボードとPCをUSBでつなぎ、「Tools」->「Port」からシリアルポートを選んで、書き込みます。

### ライブラリ {#libraries}

次のライブラリを、ライブラリマネージャでインストールします。

| ライブラリ | バージョン | 使う製品 |
| --- | --- | --- |
| [Ponoor PowerSTEP01 Library](https://github.com/ponoor/Ponoor_PowerSTEP01_Library) | 1.2.0以上 | STEP400、STEP100 |
| [Ponoor L6470 Library](https://github.com/ponoor/Ponoor_L6470_Library) | 1.2.0以上 | STEP800、STEP200 |
| [Ethernet](https://github.com/arduino-libraries/Ethernet) | 2.0.2以上 | |
| [SdFat](https://github.com/greiman/SdFat)（Bill Greiman） | 2.2.3以上 | |
| [ArduinoJson](https://arduinojson.org/) | 7.4.1以上（7.x） | |

OSCのパーサとウォッチドッグはファームウェアに入っているので、CNMAT OSCライブラリとAdafruit SleepyDogライブラリは、もう要りません。

ドライバのライブラリのバージョンは、ファームウェアのバージョンに合わせる必要があります。

| ファームウェア | Ponoor L6470 / PowerSTEP01 Library |
| --- | --- |
| 2.4.0 | 1.2.0 |
| 2.3.0 | 1.2.0 |
| 2.2.0 | 1.2.0 |
| 2.1.0以前 | 1.1.x |

### ほかのボード {#other-boards}

このリポジトリにないボード（たとえば、Arduino ZeroとEthernetシールドで作った自作のボード）は、ファームウェアを変えずにビルドできます。`-D BOARD_CUSTOM`と、インクルードパスに置いた`board_custom.h`（または`-D BOARD_CUSTOM_HEADER`で名前を指定したヘッダ）を使います。ヘッダでは、`src/boardsDef.h`のボードと同じマクロを定義します。v2.3.0で追加した機能で、製品のファームウェアは変わりません。詳しくは、[リポジトリ](https://github.com/ponoor/step-series-universal-firmware)のREADMEと、例の[`examples/custom_board`](https://github.com/ponoor/step-series-universal-firmware/tree/main/examples/custom_board)をご覧ください。

試作ボードの環境（`step400_proto_r4`、`step400_proto_r3`、`step800_proto_r3`、`step800_proto_r1`）は`platformio_prototypes.ini`にあり、既定では読み込まれません。使うには、`platformio.ini`の`extra_configs`の下にある`platformio_prototypes.ini`の前の`;`を外します。これらのボードは、保守も確認もしていません。

## STEP100とSTEP200 {#step100-200}

ファームウェアは、STEP100とSTEP200向けにもビルドできます（環境`step100`と`step200`）。ただし、v2.1.0以降、実機では確認していません。Arduino M0（Zeroのブートローダで、D2とD4が入れ替わっているもの）向けには、環境`step100_m0`と`step200_m0`があります。ビルドだけで、実機では確認していません。[スケッチの書き込み](../step100-200/upload-the-sketch.md)をご覧ください。

## ファームウェアを書き込むときの注意 {#uploading}

- **書き込む前に、電磁ブレーキの接続を外してください。** 書き込みの間は、ファームウェアが動かず、ブレーキ出力は制御されていません。STEP800では、出力が解放側になることがあります。ブレーキが保持している負荷が落下するおそれがあります。[電磁ブレーキの接続](../connections/electromagnetic-brake-wiring.md#power-on)をご覧ください。
- USBだけでは、ドライバICに電源が入りません。ファームウェアを書き込んだり、基本的なコマンドを使ったりはできますが、モータの電源を入れないと、モータを動かせず、ドライバとのやり取りもできません。
- 書き込みに失敗することがあります。その場合は、RESETスイッチをダブルクリックして、ブートローダのモードにして、もう一度試してください。このモードでは、ファームウェアは起動せず、LEDの`L`がゆっくりフェードします。シリアルポートが通常の起動のときとは別になるので、ポートを選び直してください。
