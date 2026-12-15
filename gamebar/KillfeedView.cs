using System;
using System.Globalization;
using System.IO;
using Microsoft.Gaming.XboxGameBar;
using Windows.Storage;
using Windows.UI;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Input;
using Windows.UI.Xaml.Media;
using Windows.UI.Xaml.Media.Imaging;

namespace Fdzl.GameBar
{
    sealed class KillfeedView : Grid, IDisposable
    {
        private readonly XboxGameBarWidget widget;
        private readonly StorageFolder folder = ApplicationData.Current.LocalFolder;
        private readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
        private readonly Image image = new Image { Stretch = Stretch.Uniform };
        private readonly TextBlock hint = new TextBlock {
            Text = "Enable Killfeed and select Xbox Game Bar in FDZL.",
            Margin = new Thickness(12), TextWrapping = TextWrapping.Wrap, Visibility = Visibility.Collapsed
        };
        private readonly string session = Guid.NewGuid().ToString("N");
        private long scroll;
        private bool updating;
        private bool closed;
        private DateTimeOffset imageModified;
        private DateTimeOffset nextStatus;
        private StorageFile statusFile;

        public KillfeedView(XboxGameBarWidget widget)
        {
            this.widget = widget;
            Background = new SolidColorBrush(Colors.Transparent);
            Children.Add(image);
            Children.Add(hint);
            PointerWheelChanged += Scroll;
            timer.Tick += Refresh;
            timer.Start();
        }

        private void Scroll(object sender, PointerRoutedEventArgs input)
        {
            if (widget.GameBarDisplayMode != XboxGameBarDisplayMode.Foreground) return;
            scroll -= input.GetCurrentPoint(this).Properties.MouseWheelDelta;
            nextStatus = default(DateTimeOffset);
            input.Handled = true;
        }

        private async void Refresh(object sender, object args)
        {
            if (updating || closed) return;
            updating = true;
            try
            {
                var now = DateTimeOffset.UtcNow;
                bool foreground = widget.GameBarDisplayMode == XboxGameBarDisplayMode.Foreground;
                bool visible = widget.Visible;
                if (now >= nextStatus && ActualWidth >= 1 && ActualHeight >= 1)
                {
                    if (statusFile == null)
                        statusFile = await folder.CreateFileAsync("killfeed-widget.json", CreationCollisionOption.OpenIfExists);
                    var state = string.Format(CultureInfo.InvariantCulture,
                        "{{\"session\":\"{0}\",\"width\":{1},\"height\":{2},\"scroll\":{3},\"foreground\":{4},\"visible\":{5}}}",
                        session, ActualWidth, ActualHeight, scroll, foreground ? "true" : "false", visible ? "true" : "false");
                    nextStatus = now.AddMilliseconds(500);
                    await FileIO.WriteTextAsync(statusFile, state);
                }
                if (closed) return;
                var lease = await folder.TryGetItemAsync("killfeed-active") as StorageFile;
                bool active = visible && lease != null &&
                    now - (await lease.GetBasicPropertiesAsync()).DateModified < TimeSpan.FromSeconds(4);
                if (!active)
                {
                    image.Source = null;
                    imageModified = default(DateTimeOffset);
                }

                if (active && !closed)
                {
                    var file = await folder.TryGetItemAsync("killfeed.png") as StorageFile;
                    if (file != null)
                    {
                        var properties = await file.GetBasicPropertiesAsync();
                        if (properties.Size <= 12 * 1024 * 1024 && (image.Source == null || properties.DateModified != imageModified))
                        {
                            using (var stream = await file.OpenAsync(FileAccessMode.Read))
                            {
                                var bitmap = new BitmapImage();
                                await bitmap.SetSourceAsync(stream);
                                if (!closed)
                                {
                                    image.Source = bitmap;
                                    imageModified = properties.DateModified;
                                }
                            }
                        }
                    }
                }
                hint.Visibility = foreground && image.Source == null ? Visibility.Visible : Visibility.Collapsed;
            }
            catch (IOException) { /* FDZL may replace the frame between reads. */ }
            catch (UnauthorizedAccessException) { image.Source = null; }
            catch (System.Runtime.InteropServices.COMException) { /* An incomplete frame is retried on the next tick. */ }
            finally { updating = false; }
        }

        public void Dispose()
        {
            closed = true;
            timer.Stop();
            timer.Tick -= Refresh;
            PointerWheelChanged -= Scroll;
        }
    }
}
