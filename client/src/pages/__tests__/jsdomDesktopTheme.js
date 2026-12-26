// jsdom evaluates CSS media queries at a fixed 1024 px: the real theme's `lg` (1200 px, the Plugins page's list + detail) would read as a phone.
import { createTheme } from '@mui/material/styles';
import theme from '../../theme';

const { breakpoints, ...rest } = theme;
export default createTheme({ ...rest, breakpoints: { values: { ...breakpoints.values, lg: 1000 } } });
