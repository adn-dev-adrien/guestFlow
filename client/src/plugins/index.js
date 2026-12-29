// The built-in plugin modules, client side (specs/plugins/plugins-phase-1-sdk.md rule 2). The only core file
// allowed to import a plugin folder; everything else goes through `sdk/`.
import weatherAlerts from './weather-alerts';
import schoolHolidays from './school-holidays';
import googleCalendar from './google-calendar';
import tariffRecipes from './tariff-recipes';
import gateAccess from './gate-access';
import sas from './sas';
import websiteBooking from './website-booking';
import accountingExport from './accounting-export';
import linen from './linen';
import onlinePayment from './online-payment';
import neat from './neat';
import meetch from './meetch';
import hourlyResources from './hourly-resources';
import gitesDeFranceIntake from './gites-de-france-intake';
import bookingIntake from './booking-intake';
import airbnbIntake from './airbnb-intake';
import abritelIntake from './abritel-intake';
import googleVacationRentals from './google-vacation-rentals';
import guestApp from './guest-app';
import giftVouchers from './gift-vouchers';
import domainPrivatization from './domain-privatization';
import promoCodes from './promo-codes';
import stayInvoices from './stay-invoices';

const PLUGIN_MODULES = [weatherAlerts, schoolHolidays, googleCalendar, tariffRecipes, gateAccess, sas, websiteBooking, accountingExport, linen, onlinePayment, neat, meetch, hourlyResources, gitesDeFranceIntake, bookingIntake, airbnbIntake, abritelIntake, googleVacationRentals, guestApp, giftVouchers, domainPrivatization, promoCodes, stayInvoices];

export default PLUGIN_MODULES;
