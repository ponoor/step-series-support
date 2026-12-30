---
title: 設定の仕組み
---

# 設定の仕組み

ボードの設定がどこにあり、変更がいつ有効になり、どこに保存されるかを説明します。最初にこのページをお読みください。カードとブラウザ設定ツールの詳細は、[microSDカードでの設定](microsd-card.md)と[ブラウザ設定ツール](browser-config-tool.md)にあります。

## 設定を変える3つの方法 {#overview}

- **microSDカードの設定ファイル。** ボードが起動するときに読み込みます。ファイルは、PCで作成することも、ブラウザ設定ツールで作成することもできます。
- **ブラウザ設定ツール。** USBでボードから保存された設定を読み出し、編集した設定をカードに保存します。ボードは、再起動したときに適用します。
- **OSCコマンド。** ボードが使用中の値を、すぐに変えます。[`/saveConfig`](../reference/system-settings.md#saveconfig)で、カードに保存します。

設定ファイルのすべての項目は、変更するコマンドとともに、[設定項目一覧](configuration-items.md)にあります。

## 起動時 {#at-start}

ボードがカードを読み込むのは、起動するときだけです。次の順にファイルを探し、ファイルがないとき、またはファイルが有効でないときは、ファームウェアの初期値を使います。

1. カードのルートフォルダにある`config.txt`。
2. ルートフォルダで、アルファベット順に最初の`*.json`。
3. 初期値。

詳しくは[ボードが読み込むファイル](microsd-card.md#files)をご覧ください。v2.2.0からは、受け付けなかったファイルの値は、まったく適用しません。カードがないときと同じように、初期値を使います。v2.3.0からは、ファイルの範囲外の値は範囲内に制限され、型の違う値は無視されます。[範囲外の値と型の違う値](microsd-card.md#values-out-of-range)をご覧ください。

ボードが何を読み込んだかは、[`/getConfigName`](../reference/system-settings.md#getconfigname)を送信すると分かります。返信の`/configName`には、設定名、カードとファイルを読めたか、ファイルのパス（先頭に`/`が付きます）が入っています。USBシリアルの出力でも確認できます（[USBシリアル診断](../maintenance/usb-serial-diagnosis.md)）。

## 使用中の値と保存された値 {#saved-values}

ボードは、動いている間、設定を2組メモリに持っています。ボードが使う**使用中の値**と、カードに保存する**設定のコピー**です。どちらも、起動時にカードから読み込みます。

- 設定を変えるOSCコマンドは、使用中の値と設定のコピーの両方を変えます。**保存しないと、電源を切ったときに消えます。**
- [`/saveConfig`](../reference/system-settings.md#saveconfig)は、設定のコピーをカードに書き込みます。従って、OSCで設定した値は保存されます。
- ブラウザ設定ツール（**Save to SD**）とUSBシリアルのコマンド`{`は、設定のコピーだけを変えて、カードに保存します。使用中の値は変わりません。ボードは、再起動したときに保存した値を適用します（[変更が有効になるとき](#when)）。
- 書き込み先は、起動時に読み込んだファイルです。ファイルを読み込んでいないときは、`/config.txt`です。USBシリアルのコマンド`F<path>`で、次に再起動するまで書き込み先を変えられます。[`F<path>`で決めた名前](microsd-card.md#f-path)をご覧ください。
- 設定ツールとUSBシリアルのコマンド`G`がボードから読み出す設定は、設定のコピー（保存された設定）で、使用中の値ではありません。使用中の値を取得するには、[`/getKval`](../reference/voltage-and-current-mode-settings.md#getkval)のような、OSCの取得コマンドを使います。

ボードが次の起動で読み込む値は、保存したファイルの値です。保存したあとに変えた値は入っていません。

v2.3.0より前は、設定のコピーはなく、`/saveConfig`と`G`は使用中の値を使っていました。2つの値が違うものは、[保存されるもの](#what-is-saved)をご覧ください。

## 変更が有効になるとき {#when}

**OSCコマンド**は、すぐに有効になります。コマンドによっては、モータが無励磁のときだけなど、使える状態が決まっています。各コマンドの条件は[リファレンス](../reference/index.md)にあります。

**ブラウザ設定ツール**とUSBシリアルのコマンド`{`は、保存された設定（設定のコピー）とカードのファイルだけを変えます。**動いているボードでは何も変わりません。**[`/getConfigName`](../reference/system-settings.md#getconfigname)が返す設定名も変わりません。すべての値は、ボードが**再起動**して、保存したファイルを読み込んだときに有効になります。`{`の返信にも、その旨が含まれます。カードがないとき、保存に失敗したときは、何も変わりません。

従って、設定ツールで保存したあとは、**ボードを再起動**してください。設定ツールは、保存のあとに再起動するかどうかを尋ねます。

v2.3.0より前は、`{`は多くの値を、動いているボードにもすぐに適用していました（たとえば`destIp`、通知、`electromagnetBrakeEnable`）。ほかの値は、次の再起動で有効になっていました。[変更履歴](../maintenance/changelog.md#v2-3-0-saved)をご覧ください。

## 保存されるもの {#what-is-saved}

[設定項目一覧](configuration-items.md)の項目の値が保存されます。v2.2.0からは、Rawコマンド（`/setSpeedProfileRaw`、`/setMaxSpeedRaw`、`/setMinSpeedRaw`、`/setFullstepSpeedRaw`、`/setAccRaw`、`/setDecRaw`）で設定した値も、保存されます。以前は、レジスタだけが変わっていました。

設定項目にないものは、保存されません。たとえば、位置、サーボモードの目標、サーボモードがオンかどうかです。

v2.3.0からは、ファームウェアが自分で変えた値は、使用中の値だけが変わり、保存されません。

- サーボモードがオフにした通知（[サーボモード](../guides/servo-mode.md)）。
- ブレーキの解放のために引き上げたKVAL_HOLDとTVAL_HOLD（[電磁ブレーキ](../guides/electromagnetic-brake.md)）。
- 電流モードで1/16に下げたマイクロステップ（[電圧モードと電流モード](../guides/voltage-and-current-mode.md)）。
- [`/setDestIp`](../reference/system-settings.md#setdestip)で指定した送信先のアドレス。保存される`destIp`は、ファイルの値のままです。

v2.3.0より前は、`/saveConfig`はこれらの使用中の値も保存していました。

## 保存の間 {#saving}

ボードが設定を保存している間は、何も処理しません。`/saveConfig`で約0.1s（実測）、USBシリアルのコマンド`{`で転送を含めて最大約0.3s（実測）、カードを挿して最初の保存は最大約0.7s（実測）です。この間、ウォッチドッグは停止します。**保存する前に、モータを停止してください。**

## 方法の使い分け {#which-method}

- 現場で調整する: システムを動かしながらOSCコマンドで値を変え、よくなったら`/saveConfig`を送信します。
- PCで用意する: PCで設定ファイルを作成し（[ブラウザ設定ツール](browser-config-tool.md)、または[パラメータ例](example-parameters.md)から）、カードにコピーします。
- ボードの設定を読み出して、編集して保存する: USBで、ブラウザ設定ツールを使います。

## 関連するコマンドと設定項目 {#related}

<!-- osc-related: /getConfigName, /setConfigName, /saveConfig, /resetDevice -->
<!-- generated:begin osc-related /getConfigName, /setConfigName, /saveConfig, /resetDevice -->
**関連するコマンド**

| コマンド | 引数 | 説明 |
| --- | --- | --- |
| [`/getConfigName`](../reference/system-settings.md#getconfigname) | - | `/configName`を返します。設定名、microSDカードを使えたか、設定ファイルを開けたか・解析できたか、設定ファイルのパスが含まれます。 |
| [`/setConfigName`](../reference/system-settings.md#setconfigname) | (string)configName | ボードに保存される設定名を設定します。設定を見分けるためにユーザが自由に編集できるラベルで、ディスク上のファイル名とは別のものです。 |
| [`/saveConfig`](../reference/system-settings.md#saveconfig) | - | 設定を、JSONファイルとしてmicroSDカードに保存します。保存先は、起動時に読み込んだファイルです。ファイルを読み込まなかったときは`/config.txt`です。USBシリアルの`F<path>`で、保存先のパスを変えられます。指定できるのは、ボードが起動時に読み込む名前だけです: `/config.txt`か、ルートフォルダにあって名前が`.`で始まらない`*.json`ファイル（63バ |
| [`/resetDevice`](../reference/system-settings.md#resetdevice) | - | ボード全体をリセットします。ボード上のRESETスイッチを押した場合と同じ動作です。 |
<!-- generated:end osc-related /getConfigName, /setConfigName, /saveConfig, /resetDevice -->

<!-- osc-settings: information -->
<!-- generated:begin osc-settings information -->
**関連する設定項目**

| キー | 名称 | コマンド |
| --- | --- | --- |
| [`information.configName`](configuration-items.md#information-configname) | Configuration name | `/setConfigName` |
| [`information.configVersion`](configuration-items.md#information-configversion) | Configuration version |  |
| [`information.targetProduct`](configuration-items.md#information-targetproduct) | Target product |  |
<!-- generated:end osc-settings information -->
