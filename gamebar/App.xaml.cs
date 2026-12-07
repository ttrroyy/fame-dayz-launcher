using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Gaming.XboxGameBar;
using Windows.ApplicationModel.Activation;
using Windows.Graphics.Display;
using Windows.Storage;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Media;
using Windows.UI.Xaml.Media.Imaging;

namespace Fdzl.GameBar
{
    sealed partial class App : Application
    {
        public App() { InitializeComponent(); }

        protected override void OnLaunched(LaunchActivatedEventArgs args)
        {
            if (args.PrelaunchActivated) return;
            Window.Current.Content = new TextBlock {
                Text = "Press Win + G and open FDZL Crosshair or FDZL Killfeed from the Widget Menu.",
                Margin = new Thickness(24), TextWrapping = TextWrapping.Wrap
            };
            Window.Current.Activate();
        }

        protected override void OnActivated(IActivatedEventArgs args)
        {
            var activation = args as XboxGameBarWidgetActivatedEventArgs;
            if (activation == null || !activation.IsLaunchActivation) return;

            var window = Window.Current;
            var frame = new Frame();
            window.Content = frame;
            var widget = new XboxGameBarWidget(activation, window.CoreWindow, frame);
            if (activation.AppExtensionId == "Killfeed")
            {
                var killfeed = new KillfeedView(widget);
                frame.Content = killfeed;
                window.Closed += (_, __) => killfeed.Dispose();
                window.Activate();
                return;
            }
            var crosshair = new CrosshairView(widget);
            frame.Content = crosshair;
            window.Closed += (_, __) => crosshair.Dispose();
            window.Activate();
        }
    }

    sealed class CrosshairView : Grid, IDisposable
    {
        private const int CrosshairPixels = 160;
        private readonly XboxGameBarWidget widget;
        private readonly DisplayInformation display = DisplayInformation.GetForCurrentView();
        private readonly TranslateTransform crosshairOffset = new TranslateTransform();
        private readonly Image image = new Image { Stretch = Stretch.Uniform, UseLayoutRounding = false,
            HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        private readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
        private readonly StorageFolder folder = ApplicationData.Current.LocalFolder;
        private DateTimeOffset imageModified;
        private DateTimeOffset nextStatus;
        private StorageFile statusFile;
        private bool updating;
        private bool closed;
        private bool wasVisible;
        private bool wasForeground;
        private bool wasActive;
        private uint displayWidth;
        private uint displayHeight;
        private double displayScale;

        public CrosshairView(XboxGameBarWidget widget)
        {
            this.widget = widget;
            IsHitTestVisible = false;
            image.RenderTransform = crosshairOffset;
            Children.Add(image);
            timer.Tick += Refresh;
            timer.Start();
        }

        private async void Refresh(object sender, object args)
        {
            if (updating || closed) return;
            updating = true;
            try
            {
                var now = DateTimeOffset.UtcNow;
                if (now >= nextStatus)
                {
                    nextStatus = now.AddSeconds(1);
                    if (statusFile == null)
                        statusFile = await folder.CreateFileAsync("widget-status.json", CreationCollisionOption.OpenIfExists);
                    var state = "{\"pinned\":" + (widget.Pinned ? "true" : "false") +
                        ",\"clickThrough\":" + (widget.ClickThroughEnabled ? "true" : "false") + "}";
                    await FileIO.WriteTextAsync(statusFile, state);
                }
                if (!widget.Visible)
                {
                    wasVisible = false;
                    return;
                }
                var lease = await folder.TryGetItemAsync("dayz-active") as StorageFile;
                bool foreground = widget.GameBarDisplayMode == XboxGameBarDisplayMode.Foreground;
                bool active = lease != null && DateTimeOffset.UtcNow -
                    (await lease.GetBasicPropertiesAsync()).DateModified < TimeSpan.FromSeconds(4);
                uint width = display.ScreenWidthInRawPixels;
                uint height = display.ScreenHeightInRawPixels;
                double scale = display.RawPixelsPerViewPixel;
                bool center = !wasVisible || (foreground && !wasForeground) || (active && !wasActive) ||
                    width != displayWidth || height != displayHeight || scale != displayScale;
                wasVisible = true;
                wasForeground = foreground;
                wasActive = active;
                displayWidth = width;
                displayHeight = height;
                displayScale = scale;
                if (center)
                {
                    try { await widget.CenterWindowAsync(); }
                    catch (COMException) { /* Game Bar can reject a move during a display transition. */ }
                    if (closed) return;
                }
                image.Visibility = foreground || active ? Visibility.Visible : Visibility.Collapsed;
                if (image.Visibility == Visibility.Collapsed) return;
                PositionCrosshair(active ? await FileIO.ReadTextAsync(lease) : "");

                var file = await folder.TryGetItemAsync("crosshair.svg") as StorageFile;
                if (file == null)
                {
                    image.Source = null;
                    imageModified = default(DateTimeOffset);
                    return;
                }
                var modified = (await file.GetBasicPropertiesAsync()).DateModified;
                if (image.Source != null && modified == imageModified) return;
                using (var stream = await file.OpenAsync(FileAccessMode.Read))
                {
                    if (stream.Size > 2 * 1024 * 1024) return;
                    var source = new SvgImageSource { RasterizePixelWidth = CrosshairPixels, RasterizePixelHeight = CrosshairPixels };
                    if (await source.SetSourceAsync(stream) == SvgImageSourceLoadStatus.Success && !closed)
                    {
                        image.Source = source;
                        imageModified = modified;
                    }
                }
            }
            catch (IOException) { /* The launcher may replace the file between reads. */ }
            catch (UnauthorizedAccessException) { image.Source = null; }
            finally { updating = false; }
        }

        private void PositionCrosshair(string position)
        {
            double scale = displayScale > 0 ? displayScale : 1;
            image.Width = image.Height = CrosshairPixels / scale;
            crosshairOffset.X = crosshairOffset.Y = 0;
            if (ActualWidth <= 0 || ActualHeight <= 0) return;

            double x = 0.5;
            double y = 0.5;
            double left = 0;
            double top = 0;
            double targetWidth = displayWidth;
            double targetHeight = displayHeight;
            var parts = position.Split(' ');
            if (parts.Length == 6)
            {
                double[] values = new double[6];
                for (int i = 0; i < values.Length; i++)
                {
                    if (!double.TryParse(parts[i], NumberStyles.Float, CultureInfo.InvariantCulture, out values[i]) ||
                        double.IsInfinity(values[i]) || double.IsNaN(values[i])) return;
                }
                x = values[0];
                y = values[1];
                targetWidth = values[2];
                targetHeight = values[3];
                left = values[4];
                top = values[5];
            }

            var bounds = widget.WindowBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0 || targetWidth <= 0 || targetHeight <= 0) return;
            // Compare the host width to the XAML viewport to put both geometries in the same units.
            double units = Math.Abs(bounds.Width / scale - ActualWidth) < Math.Abs(bounds.Width - ActualWidth) ? scale : 1;
            double contentX = (bounds.X + bounds.Width / 2) / units;
            double titleHeight = Math.Max(0, bounds.Height / units - ActualHeight);
            double contentY = bounds.Y / units + titleHeight + ActualHeight / 2;
            double dx = x * targetWidth / scale - contentX;
            double dy = y * targetHeight / scale - contentY;
            // A secondary monitor may use desktop-relative instead of display-relative bounds.
            double globalX = dx + left / scale;
            double globalY = dy + top / scale;
            if (globalX * globalX + globalY * globalY < dx * dx + dy * dy)
            {
                dx = globalX;
                dy = globalY;
            }
            double maxX = Math.Max(0, (ActualWidth - image.Width) / 2);
            double maxY = Math.Max(0, (ActualHeight - image.Height) / 2);
            crosshairOffset.X = Math.Max(-maxX, Math.Min(dx, maxX));
            crosshairOffset.Y = Math.Max(-maxY, Math.Min(dy, maxY));
        }

        public void Dispose()
        {
            closed = true;
            timer.Stop();
            timer.Tick -= Refresh;
        }
    }
}
