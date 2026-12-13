package ren.cosine.hanori.core.theme

import android.app.Activity
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat

@Immutable
data class HanoriExtendedColors(
    val isDark: Boolean,
    val glass: Color,
    val glassStrong: Color,
    val glassRim: Color,
    val accentIcon: Color,
    val hairline: Color,
    val ok: Color,
    val telegram: Color,
    val warn: Color,
)

private val LightExtended = HanoriExtendedColors(
    isDark = false,
    glass = SakuraGlass,
    glassStrong = SakuraGlassStrong,
    glassRim = Color(0xF0FFFFFF),
    accentIcon = SakuraAccentIcon,
    hairline = SakuraHairline,
    ok = HanoriOkLight,
    telegram = HanoriTelegramLight,
    warn = HanoriWarnLight,
)

private val DarkExtended = HanoriExtendedColors(
    isDark = true,
    glass = YozakuraGlass,
    glassStrong = YozakuraGlassStrong,
    glassRim = Color(0x33F0A8C5),
    accentIcon = YozakuraAccent,
    hairline = YozakuraHairline,
    ok = HanoriOkDark,
    telegram = HanoriTelegramDark,
    warn = HanoriWarnDark,
)

val LocalHanoriColors = staticCompositionLocalOf { LightExtended }

private val HanoriLightScheme = lightColorScheme(
    primary = SakuraAccent,
    onPrimary = SakuraOnAccent,
    primaryContainer = SakuraAccentSoft,
    onPrimaryContainer = SakuraOnAccentSoft,
    background = SakuraCanvas,
    onBackground = SakuraInk,
    surface = SakuraSurface,
    onSurface = SakuraInk,
    surfaceVariant = SakuraSurfaceTonal,
    onSurfaceVariant = SakuraInkSecondary,
    outline = SakuraOutline,
    outlineVariant = SakuraHairline,
)

private val HanoriDarkScheme = darkColorScheme(
    primary = YozakuraAccent,
    onPrimary = YozakuraOnAccent,
    primaryContainer = YozakuraAccentSoft,
    onPrimaryContainer = YozakuraOnAccentSoft,
    background = YozakuraCanvas,
    onBackground = YozakuraInk,
    surface = YozakuraSurface,
    onSurface = YozakuraInk,
    surfaceVariant = YozakuraSurfaceTonal,
    onSurfaceVariant = YozakuraInkSecondary,
    outline = YozakuraOutline,
    outlineVariant = YozakuraHairline,
)

// Strict 4-token Shape Scale: 10dp / 16dp / 24dp / CircleShape
val HanoriShapes = Shapes(
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(24.dp),
    extraLarge = CircleShape,
)

// Disciplined 5-step Typography (>= 11sp floor)
private val HanoriTypography = Typography(
    headlineSmall = TextStyle(fontSize = 24.sp, lineHeight = 30.sp, fontWeight = FontWeight.Bold),
    titleLarge = TextStyle(fontSize = 18.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold),
    titleMedium = TextStyle(fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold),
    bodyLarge = TextStyle(fontSize = 14.sp, lineHeight = 21.sp, fontWeight = FontWeight.Normal),
    bodyMedium = TextStyle(fontSize = 12.sp, lineHeight = 17.sp, fontWeight = FontWeight.Normal),
    labelLarge = TextStyle(fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold),
    labelMedium = TextStyle(fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold),
    labelSmall = TextStyle(fontSize = 11.sp, lineHeight = 14.sp, fontWeight = FontWeight.SemiBold),
)

@Composable
fun HanoriTheme(
    darkTheme: Boolean = false,
    content: @Composable () -> Unit,
) {
    val colorScheme = if (darkTheme) HanoriDarkScheme else HanoriLightScheme
    val extended = if (darkTheme) DarkExtended else LightExtended
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window
            if (window != null) {
                WindowCompat.getInsetsController(window, view).isAppearanceLightStatusBars = !darkTheme
            }
        }
    }

    CompositionLocalProvider(LocalHanoriColors provides extended) {
        MaterialTheme(
            colorScheme = colorScheme,
            shapes = HanoriShapes,
            typography = HanoriTypography,
            content = content,
        )
    }
}
